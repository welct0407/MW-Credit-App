"""R234 (owner, 22 December 2026): who a payment slip is booked to, tested as a matrix from the owner's rules, not from the code.

Every case runs the real path: the poll scan (`conversation_poll.scan`, groups and direct chats) or the webhook ingest
(direct messages), then `receipt_run.process` (identity, second read, payer name, learning), and the verdict is read from
the job row: whether it is booked, to whom, whether `review_cycle.automatic_payment` would post it without a Reviewer, and
which payer name would be learned. The rules numbered in the comments are the owner's:

1. our own accounts (business, `receipt_service_usernames`) are never members and never send slips;
2. all linked Instagram accounts of a borrower are that one borrower (groups and direct chats);
3. both partners are forwarders in any chat;
4. a referrer's slip (or a partner's slip in the referrer's name) in a referred borrower's group is that borrower's
   payment; no referrer name is saved on the borrower or the reverse; a referrer's own group stays their own; the owner is
   asked only with two or more borrowers besides the referrer;
5. a partner's direct slip in a referrer's name asks the owner unless the nickname follows; a referrer's own direct message
   is never booked automatically;
6. second accounts, referrers and partners in a group are booked automatically; unknown senders never;
7. money leaving our own accounts (also between them) is ignored; a real incoming payment never;
8. one second read, only for an unreadable or unmatched payer name, no names given to it, used only on full agreement;
9. unknown senders, unread groups and files reach the Review page;
10. with the new switches off nothing changes (rule 7 aside, under its own switch).

Synthetic names, accounts and identities only; no network. Restart during the second read is a BaseException from the
second reader, which no `except Exception` of the worker can swallow, as a killed process would not be.
"""
import hashlib
import json
import time
import unittest
from datetime import UTC, datetime
from unittest.mock import Mock, patch

from mw_integration_agent.config import ConfigurationError, load_json, validate_config
from mw_integration_agent.conversation_poll import scan
from mw_integration_agent.receipt_hold import held_text
from mw_integration_agent.receipt_identity import receipt_borrower
from mw_integration_agent.receipt_journal import ReceiptJournal
from mw_integration_agent.receipt_rules import ReceiptInvalid, SenderUnbound
from mw_integration_agent.receipt_run import process
from mw_integration_agent.review_cycle import automatic_payment
from mw_integration_agent.journal import IngressJournal
import test_hold_designation as designation
from test_config import ROOT
from test_payer_resolution import CUTOFF, PayerBase, borrower, master, slip

NOTHING = {'loans': [], 'charges': []}
BUSINESS = ('999', 'business')
IDS = {  # key: (Instagram id, username); the key is also the borrower's row id where it is a borrower
    'biz': BUSINESS, 'svc': ('998', 'svc_ack'), 'p': ('501', 'partner_one'), 'q': ('502', 'partner_two'),
    'rho': ('101', 'rho_main'), 'rho2': ('102', 'rho_alt'), 'bea': ('201', 'bea_main'), 'bea2': ('202', 'bea_alt'),
    'cal': ('301', 'cal_main'), 'dan': ('401', 'dan_main'), 'eve': ('601', 'eve_main'), 'zed': ('701', 'zed_stranger'),
    'lou': ('801', 'lou_main'), 'lee': ('802', 'lee_main'), 'sam': ('811', 'sam_main'), 'ann': ('901', 'ann_main'),
    'ghost': ('777', ''),
}
NAMES = {'rho': 'Rho Referrer', 'bea': 'Bea Borrower', 'cal': 'Cal Thirdone', 'dan': 'Dan Plainone', 'eve': 'Eve Switchedoff',
         'lou': 'Lou Loopone', 'lee': 'Lee Looptwo', 'sam': 'Sam Selfref', 'ann': 'Ann Sharedname'}
OURS = 'xxx-x-x6789-x'   # fits the synthetic cash account 'a' (1234567890)
OTHER = '987-6-54321-0'  # nobody's
HOLDER = 'นางสาว ทดลอง บัญชีเรา'
HOLDERS = {'a': 'ทดลอง บัญชีเรา', 'b': 'ตัวอย่าง บัญชีสอง'}
AUTO = {'receipt_auto_payment_enabled': True, 'receipt_auto_payment_cutoff': CUTOFF}
RULES = {'receipt_people_rules_enabled': True, 'receipt_unhandled_review_enabled': True, 'receipt_service_usernames': ['svc_ack'],
         'receipt_forwarder_partner_ids': ['q'], **AUTO}
OUTGOING = {'receipt_outgoing_ignore_enabled': True, 'receipt_outgoing_senders': HOLDERS}
SECOND = {'receipt_second_read_enabled': True}


def peer(key):
    return {'id': IDS[key][0], 'username': IDS[key][1]}


def world():
    """The synthetic book. rho refers bea and cal; lou and lee refer each other; sam refers itself; eve is switched off."""
    def person(key, **extra):
        row = borrower(key, IDS[key][1], NAMES[key])
        row.update(extra)
        return row
    rows = [person('rho', linked=['rho_alt']), person('bea', linked=['bea_alt'], referrer='rho'), person('cal', referrer='rho'),
            person('dan'), person('eve', referrer='ann'), person('lou', referrer='lee'), person('lee', referrer='lou'),
            person('sam', referrer='sam'), person('ann')]
    rows[4]['enabled'] = False  # eve
    book = master(*rows)
    book['accounts'].append({'id': 'b', 'label': 'Second synthetic account', 'active': True, 'number': '9876543210', 'alternative': None})
    book['partners'] = [{'id': 'p', 'username': IDS['p'][1], 'email': 'p@example.invalid', 'language': 'English', 'enabled': True},
                        {'id': 'q', 'username': IDS['q'][1], 'email': 'q@example.invalid', 'language': 'English', 'enabled': True}]
    return book


def booked(who, auto=True, learned=None):
    return ('booked', who, auto, learned)


def held(code):
    return ('review', code)


GONE = ('none',)          # no job, or a job that was ignored without a Reviewer
NOT_AUTO = 'not automatic'   # asked (held, or booked for a Reviewer to confirm): never posted alone, never ignored
NEVER_AUTO = 'never automatic'  # as NOT_AUTO, or ignored: only a slip that no Reviewer needs to see may be missing


class Crash(BaseException):
    """A killed worker: not an Exception, so process() cannot turn it into a retry."""


class PeopleBase(PayerBase):
    def setUp(self):
        super().setUp()
        self.n = 0
        self.fresh()
        for target in ('mw_integration_agent.receipt_identity.Instagram', ):
            patcher = patch(target, side_effect=lambda *_: self.api)
            patcher.start()
            self.addCleanup(patcher.stop)
        patcher = patch('mw_integration_agent.review_proposal.facts', side_effect=lambda *_: NOTHING)
        patcher.start()
        self.addCleanup(patcher.stop)

    def fresh(self, *flags, **extra):
        """A new journal, a new book and a new Instagram; the config is the base one plus the flag dicts and keys given."""
        self.n += 1
        self.groups, self.values, self.images, self.extracted = [], {}, {}, []
        self.m = world()
        self.config = {'instagram_account_id': BUSINESS[0], 'payer_name_cutoff': CUTOFF, 'receipt_forwarding_enabled': True,
                       'receipt_forwarder_partner_id': 'p', 'receipt_group_account_username': BUSINESS[1],
                       'receipt_forwarding_cutoff': CUTOFF, 'conversation_poll_cutoff': CUTOFF}
        for flag in flags:
            self.config.update(flag)
        self.config.update(extra)
        if self.config.get('receipt_people_rules_enabled') is not True:   # receipt_master reads the linked accounts only with the switch
            for row in self.m['borrowers']:
                row.pop('linked', None)
        self.j = ReceiptJournal(self.root / f'people{self.n}.db', config=self.config)  # the worker passes its config, as run() does
        self.addCleanup(self.j.close)
        self.ingress = IngressJournal(self.root / f'ingress{self.n}.db')
        self.addCleanup(self.ingress.close)
        self.api = Mock(request=Mock(side_effect=lambda *_: {'data': self.groups}))
        self.now = time.time()

    # --- Instagram side -------------------------------------------------------------------------------------------
    def add_group(self, listed, posts, cid=None, business=True, age=600):
        """A conversation listing `listed` (keys) next to the business account, with `posts` in time order:
        (message id, sender key, 'image' | 'file' | 'text' | 'pdf' | 'video', text)."""
        cid = cid or f'conversation-{len(self.groups) + 1}'
        people = ([peer('biz')] if business else []) + [peer(key) for key in listed]
        messages = []
        for index, post in enumerate(posts):
            mid, who, kind = post[:3]
            text = post[3] if len(post) > 3 else None
            stamp = datetime.fromtimestamp(self.now - age + index, UTC).isoformat()
            attachments = {'image': [{'image_data': {'url': 'https://scontent.fbcdn.net/' + mid}}],
                           'file': [{'id': 'f-' + mid, 'file_url': 'https://scontent.fbcdn.net/file/' + mid, 'mime_type': 'image/jpeg'}],
                           'pdf': [{'id': 'f-' + mid, 'file_url': 'https://scontent.fbcdn.net/file/' + mid, 'mime_type': 'application/pdf'}],
                           'zip': [{'id': 'f-' + mid, 'file_url': 'https://scontent.fbcdn.net/file/' + mid, 'mime_type': 'application/zip'}],
                           'video': [{'id': 'f-' + mid, 'video_data': {'url': 'https://scontent.fbcdn.net/v/' + mid}}],
                           'text': []}[kind]
            body = {'id': mid, 'created_time': stamp, 'from': {'id': IDS[who][0], 'username': IDS[who][1]} if IDS[who][1] else {'id': IDS[who][0]},
                    'attachments': {'data': attachments}}
            if text is not None:
                body['message'] = text
            messages.append(body)
        conversation = {'id': cid, 'participants': {'data': people}, 'messages': {'data': messages[::-1]}}
        self.groups.append(conversation)
        return conversation

    def poll(self):
        return scan(self.config, self.api, self.m, self.j, self.now + 1)

    def identity(self, _config, sender):
        """The conversation directory: an id bound to the username some conversation lists; an unlisted id is unbound."""
        sender = str(sender)
        listed = {p['id']: p['username'] for g in self.groups for p in g['participants']['data']}
        if sender in listed:
            return {'id': sender, 'username': listed[sender]}
        raise SenderUnbound(frozenset(listed.values()))

    def direct(self, who, mid, texts=(), kind='image', stamp=None):
        """A direct message to the business account (the webhook): the chat is listed, then the message is ingested."""
        if not any(g['id'] == 'dm-' + who for g in self.groups):
            self.groups.append({'id': 'dm-' + who, 'participants': {'data': [peer('biz'), peer(who)]}, 'messages': {'data': []}})
        stamp = stamp or time.time()
        attachment = ({'url': 'https://scontent.fbcdn.net/' + mid, 'type': 'image'} if kind == 'image' else {'url': '', 'type': 'file'})
        batch = [{'message_id': mid, 'sender_id': IDS[who][0], 'timestamp': stamp, 'text': '', 'attachments': [attachment]}]
        for index, item in enumerate(texts):
            text, delay = item if isinstance(item, tuple) else (item, 1 + index)
            batch.append({'message_id': f'{mid}-t{index}', 'sender_id': IDS[who][0], 'timestamp': stamp + delay, 'text': text, 'attachments': []})
        self.ingress.capture(mid, batch)
        self.j.ingest(self.ingress.db, 1)

    # --- the worker ---------------------------------------------------------------------------------------------
    def value(self, mid, payer, **extra):
        extra.setdefault('reference', 'SYN' + hashlib.sha256(mid.encode()).hexdigest()[:10].upper())
        self.values[mid] = slip(payer, **extra)
        return self.values[mid]

    def work(self, second=None, only=None):
        for job in self.j.pending():
            if only is None or job['message_id'] in only:
                self.run_job_now(job, second)

    def run_job_now(self, job, second=None):
        mid = job['message_id']

        def extractor(_config, _image):
            self.extracted.append(mid)
            return self.values[mid]

        def fetch(_url):
            data = self.images.get(mid, b'image-' + job['id'].encode())
            return data, hashlib.sha256(data).hexdigest()
        options = {'second': second} if second is not None else {}
        process(job, self.j, self.config, self.m, fetch=fetch, extractor=extractor, identity_reader=self.identity, **options)

    def rows(self, mid):
        return [dict(r) for r in self.j.db.execute('SELECT * FROM receipt_jobs WHERE message_id=? ORDER BY id', (mid,))]

    def verdict(self, mid):
        rows = self.rows(mid)
        if not rows:
            return GONE
        row = rows[0]
        status, detail = row['status'], row['detail']
        if status == 'VALIDATED':
            result = json.loads(row['result'])
            change = result['receipt'].get('payer_lines')
            learned = None
            if change:
                before = (change['before'] or '').split('\n')
                learned = tuple(line for line in change['after'].split('\n') if line not in before)
            return booked(result['borrower']['id'], automatic_payment(self.config, row, {'action': 'Lump Sum'}), learned)
        if status == 'IGNORED':
            return GONE
        return ('review', detail) if status == 'REVIEW' else (status.lower(), detail)

    def expect(self, got, want, label=''):
        if want == NOT_AUTO:
            ok = (got[0] == 'review') or (got[0] == 'booked' and got[2] is False)
            self.assertTrue(ok, f'{label}: expected asked or held, never automatic, got {got}')
        elif want == NEVER_AUTO:
            self.assertFalse(got[0] == 'booked' and got[2] is True, f'{label}: must not be automatic, got {got}')
        elif isinstance(want, tuple) and want and want[0] == 'booked' and len(want) == 4 and want[3] == '*':
            self.assertEqual(got[:3], want[:3], label)
        else:
            self.assertEqual(got, want, label)

    # --- one scenario of the matrix -----------------------------------------------------------------------------
    def in_group(self, listed, who, payer, kind='image', mid='m1', before=(), flags=(), extra=None, second=None, unlisted=False, alone=False,
                 **value):
        """`who` posts one slip in the group; returns the verdict. before: earlier posts (message id, sender, kind, text).
        The partner is in every real group, and the sender is listed unless `unlisted`; `alone` leaves both out."""
        members = list(listed)
        if not alone and 'p' not in members:
            members.append('p')
        if not alone and not unlisted and who not in members and who != 'biz':
            members.append(who)
        self.fresh(*flags, **(extra or {}))
        self.add_group(members, [*before, (mid, who, kind)])
        self.poll()
        if kind == 'image':
            self.value(mid, payer, **value)
        self.work(second)
        return self.verdict(mid)

    def dm(self, who, payer, texts=(), route='webhook', kind='image', flags=(RULES,), extra=None, mid='m1', second=None, **value):
        self.fresh(*flags, **(extra or {}))
        if route == 'webhook':
            self.direct(who, mid, texts, kind)
        else:
            self.add_group([who], [(mid, who, kind)], business=True)
            self.poll()
        if kind == 'image':
            self.value(mid, payer, **value)
        self.work(second)
        return self.verdict(mid)

    def matrix(self, cases, flags=()):
        for label, listed, who, payer, want, *options in cases:
            with self.subTest(label):
                self.expect(self.in_group(listed, who, payer, flags=flags, **(options[0] if options else {})), want, label)


class GroupMatrixTests(PeopleBase):
    """Rules 1, 2, 3, 4 and 6 in groups: every sender kind against the groups that change the answer."""
    ON = (RULES,)

    def test_referrer_and_referred_in_one_group(self):
        # rho refers bea; the subject of the group is bea. (rules 2, 3, 4, 6)
        group = ['rho', 'bea']
        self.matrix([
            ('the borrower, own name', group, 'bea', NAMES['bea'], booked('bea')),
            ('the borrower sends the referrer name: the borrower pays, the name is not saved', group, 'bea', NAMES['rho'], booked('bea')),
            ('the referrer, own name: the referred borrower pays', group, 'rho', NAMES['rho'], booked('bea')),
            ('the referrer, the borrower name', group, 'rho', NAMES['bea'], booked('bea')),
            ('a partner, the referrer name: the referred borrower pays, nothing saved', group, 'p', NAMES['rho'], booked('bea')),
            ('the second partner, the referrer name', group, 'q', NAMES['rho'], booked('bea')),
            ('a partner, the borrower name', group, 'p', NAMES['bea'], booked('bea')),
            ('the second partner, the borrower name', group, 'q', NAMES['bea'], booked('bea')),
            ('a partner, a new name is saved on the borrower', group, 'p', 'Zed Newpayer', booked('bea', True, ('Zed Newpayer',))),
            ('the referrer, a new name is not saved', group, 'rho', 'Zed Newpayer', booked('bea', True, None)),
        ] + [('a partner listed in the group', group + ['p'], 'p', NAMES['rho'], booked('bea'))], flags=self.ON)

    def test_referrer_is_never_saved_on_the_borrower_nor_the_reverse(self):
        self.matrix([
            ("the referrer's own group, the referred borrower's name: the referrer pays and nothing is saved", ['rho'], 'rho', NAMES['bea'],
             booked('rho', True, None)),
            ("the referrer's own group, own name", ['rho'], 'rho', NAMES['rho'], booked('rho')),
            ("the referrer's own group, a new name is the referrer's own", ['rho'], 'rho', 'Zed Newpayer', booked('rho', True, ('Zed Newpayer',))),
            ("the referrer's own group, the partner posts the referrer name", ['rho'], 'p', NAMES['rho'], booked('rho')),
            ("the referrer's own group, the partner posts the referred borrower's name: asked", ['rho'], 'p', NAMES['bea'],
             held('PAYER_NAME_OTHER_BORROWER')),
            ('the referred borrower alone, the referrer name posted by a partner', ['bea'], 'p', NAMES['rho'], booked('bea')),
            ('the referred borrower alone, the referrer name posted by the borrower', ['bea'], 'bea', NAMES['rho'], booked('bea')),
        ], flags=self.ON)

    def test_two_or_more_borrowers_besides_the_referrer_ask_the_owner(self):
        for label, group in (('two referred', ['rho', 'bea', 'cal']), ('one referred, one unrelated', ['rho', 'bea', 'dan'])):
            with self.subTest(label):
                self.matrix([
                    ('the referrer, own name', group, 'rho', NAMES['rho'], held('PAYER_UNRESOLVED')),
                    ('a partner, the referrer name', group, 'p', NAMES['rho'], held('PAYER_UNRESOLVED')),
                    ('the second partner, the referrer name', group, 'q', NAMES['rho'], held('PAYER_UNRESOLVED')),
                    ('the referrer sends the first borrower name: the name decides', group, 'rho', NAMES['bea'], booked('bea')),
                    ('a borrower pays for themselves', group, 'bea', NAMES['bea'], booked('bea')),
                    ('a borrower, the referrer name: the sender decides', group, 'bea', NAMES['rho'], booked('bea')),
                ], flags=self.ON)

    def test_a_group_without_the_referrer_is_a_normal_forwarder_group(self):
        group = ['bea', 'dan']
        self.matrix([
            ('partner, first borrower', group, 'p', NAMES['bea'], booked('bea')),
            ('second partner, second borrower', group, 'q', NAMES['dan'], booked('dan')),
            ('partner, the absent referrer name', group, 'p', NAMES['rho'], held('PAYER_UNRESOLVED')),
            ('partner, unreadable name', group, 'p', 'ท***', held('PAYER_NAME_UNREADABLE')),
            ('partner, unknown name', group, 'p', 'Zed Newpayer', held('PAYER_UNRESOLVED')),
        ], flags=self.ON)

    def test_both_partners_are_forwarders_in_any_chat(self):
        # Rule 3: a configuration with both partner ids in the list, or one id and the list, gives the same answer.
        for label, extra in (('both in the list', {'receipt_forwarder_partner_id': 'p', 'receipt_forwarder_partner_ids': ['p', 'q']}),
                             ('one id and a list', {'receipt_forwarder_partner_id': 'q', 'receipt_forwarder_partner_ids': ['p']}),
                             ('the list only', {'receipt_forwarder_partner_id': None, 'receipt_forwarder_partner_ids': ['p', 'q']})):
            for sender in ('p', 'q'):
                with self.subTest(label, sender=sender):
                    self.expect(self.in_group(['bea'], sender, NAMES['bea'], flags=(RULES,), extra=extra), booked('bea'), label)
        with self.subTest('a partner not configured is nobody'):
            got = self.in_group(['bea'], 'q', NAMES['bea'], flags=(RULES,), extra={'receipt_forwarder_partner_ids': []})
            self.expect(got, NOT_AUTO)

    def test_second_accounts_are_the_borrower_in_every_group(self):
        # Rule 2: a group listing only the secondary account is scanned; two accounts of one borrower are one borrower.
        self.matrix([
            ('secondary account only, the borrower pays', ['bea2'], 'bea2', NAMES['bea'], booked('bea')),
            ('secondary account only, a partner pays for them', ['bea2', 'p'], 'p', NAMES['bea'], booked('bea')),
            ('secondary account only, the referrer pays', ['bea2', 'rho'], 'rho', NAMES['rho'], booked('bea')),
            ('both accounts, the secondary posts', ['bea', 'bea2'], 'bea2', NAMES['bea'], booked('bea')),
            ('both accounts, a partner is not asked who the borrower is', ['bea', 'bea2', 'p'], 'p', NAMES['bea'], booked('bea')),
            ('both accounts, a partner new name is saved once on the borrower', ['bea', 'bea2', 'p'], 'p', 'Zed Newpayer',
             booked('bea', True, ('Zed Newpayer',))),
            ('referrer secondary account posts in the borrower group', ['rho2', 'bea'], 'rho2', NAMES['rho'], booked('bea')),
            ('referrer secondary account only, own group', ['rho2'], 'rho2', NAMES['rho'], booked('rho')),
            ('both referrer accounts and the borrower: still one referrer', ['rho', 'rho2', 'bea'], 'rho2', NAMES['rho'], booked('bea')),
            ('both accounts of both borrowers, a partner, the name decides', ['bea', 'bea2', 'dan'], 'p', NAMES['dan'], booked('dan')),
        ], flags=self.ON)

    def test_our_own_accounts_are_nobody(self):
        # Rule 1: they never count as members and never post slips; here the acknowledgement account is in the group.
        self.matrix([
            ('the service account posts a slip image', ['bea', 'svc'], 'svc', NAMES['bea'], GONE),
            ('the business account posts a slip image', ['bea'], 'biz', NAMES['bea'], GONE),
            ('the service account is not a member: one borrower is left for the partner', ['bea', 'svc', 'p'], 'p', NAMES['bea'], booked('bea')),
            ('the service account in the referrer group', ['rho', 'bea', 'svc'], 'rho', NAMES['rho'], booked('bea')),
            ('only the service account and the partner: unread group', ['svc', 'p'], 'p', NAMES['bea'], NOT_AUTO),
        ], flags=self.ON)
        with self.subTest('the service account is a member only without the switch'):
            self.fresh(RULES)
            self.add_group(['bea', 'svc'], [('m1', 'svc', 'file')])
            self.poll()
            self.assertEqual(self.rows('m1'), [])

    def test_unknown_senders_are_never_booked_automatically(self):
        # Rules 6 and 9: the payer name may still find the borrower, but a Reviewer decides; nothing is ignored.
        group = ['rho', 'bea']
        self.matrix([
            ('a stranger, the borrower name', group + ['zed'], 'zed', NAMES['bea'], NOT_AUTO),
            ('a stranger who is not even listed', group, 'zed', NAMES['bea'], NOT_AUTO, {'unlisted': True}),
            ('a sender without any username who is not listed', group, 'ghost', NAMES['bea'], NOT_AUTO, {'unlisted': True}),
            ('a stranger, the referrer name', group + ['zed'], 'zed', NAMES['rho'], NOT_AUTO),
            ('a stranger, no known name', group + ['zed'], 'zed', 'Zed Newpayer', held('PAYER_UNRESOLVED')),
            ('a switched-off borrower, own name', group + ['eve'], 'eve', NAMES['eve'], NOT_AUTO),
            ('a switched-off borrower, the borrower name', group + ['eve'], 'eve', NAMES['bea'], NOT_AUTO),
        ], flags=self.ON)
        self.assertNotEqual(self.in_group(['rho', 'bea', 'zed'], 'zed', NAMES['bea'], flags=(RULES,)), GONE, 'rule 9: it reaches the Review page')

    def test_a_switched_off_borrower_in_the_group_asks_the_owner(self):
        self.matrix([
            ('partner, one enabled and one switched-off borrower', ['bea', 'eve'], 'p', NAMES['bea'], NOT_AUTO),
            ('referrer, the referred borrower and a switched-off one', ['rho', 'bea', 'eve'], 'rho', NAMES['rho'], NOT_AUTO),
            ('the enabled borrower posts their own slip', ['bea', 'eve'], 'bea', NAMES['bea'], booked('bea')),
            ('the switched-off borrower posts', ['bea', 'eve'], 'eve', NAMES['eve'], NOT_AUTO),
            ('a group of only the switched-off borrower and the partner', ['eve', 'p'], 'p', NAMES['eve'], NOT_AUTO),
        ], flags=self.ON)

    def test_referrer_loops_and_self_referrers_never_book_blindly(self):
        self.matrix([
            ('a loop: each is the other referrer; one posts', ['lou', 'lee'], 'lou', NAMES['lou'], NOT_AUTO),
            ('a loop: a partner posts', ['lou', 'lee', 'p'], 'p', NAMES['lou'], NOT_AUTO),
            ('a loop member alone with a partner', ['lou', 'p'], 'p', NAMES['lou'], booked('lou')),
            ('a loop member alone, own post', ['lou'], 'lou', NAMES['lou'], booked('lou')),
            ('a self-referrer is an ordinary borrower', ['sam', 'p'], 'p', NAMES['sam'], booked('sam')),
            ('a self-referrer posts alone', ['sam'], 'sam', NAMES['sam'], booked('sam')),
        ], flags=self.ON)

    def test_shared_names_ask_instead_of_guessing(self):
        # Two borrowers saved with the same payer line.
        self.fresh(RULES)
        self.m['borrowers'][3]['payer'] = NAMES['bea']      # dan now shares bea's name
        self.add_group(['bea', 'dan', 'p'], [('m1', 'p', 'image')])
        self.poll()
        self.value('m1', NAMES['bea'])
        self.work()
        self.expect(self.verdict('m1'), held('PAYER_UNRESOLVED'))
        # A referrer who shares the name with their referred borrower: in the borrower's own group it is the borrower's.
        self.fresh(RULES)
        self.m['borrowers'][0]['payer'] = NAMES['bea']      # rho shares bea's name
        self.add_group(['rho', 'bea'], [('m1', 'rho', 'image')])
        self.poll()
        self.value('m1', NAMES['bea'])
        self.work()
        self.expect(self.verdict('m1'), booked('bea'))

    def test_a_linked_account_of_two_borrowers_belongs_to_nobody(self):
        self.fresh(RULES)
        self.m['borrowers'][3]['linked'] = ['bea_alt']      # dan also claims bea's secondary account
        self.add_group(['bea2', 'p'], [('m1', 'bea2', 'image')])
        self.poll()
        self.value('m1', NAMES['bea'])
        self.work()
        self.expect(self.verdict('m1'), NOT_AUTO)

    def test_a_member_instagram_stopped_listing(self):
        # R151/R234: a borrower who wrote in the group still counts as a member while Instagram lists nobody for them.
        cases = [
            ('a partner posts; the borrower is not listed but wrote', ['p', 'zed'], 'p', NAMES['bea'], booked('bea'),
             {'before': [('t1', 'bea', 'text', 'hello')]}),
            ('a partner posts; the borrower is not listed and never wrote: nobody is the subject', ['p', 'zed'], 'p', NAMES['bea'], NOT_AUTO),
            ('the unlisted borrower posts their own slip', ['p', 'zed'], 'bea', NAMES['bea'], booked('bea'), {'unlisted': True}),
            ('the unlisted referrer posts in the listed borrower group: named by the message', ['bea', 'p'], 'rho', NAMES['rho'],
             booked('bea'), {'unlisted': True}),
            ('the unlisted referrer, a partner posts in the referrer name', ['bea', 'p'], 'p', NAMES['rho'], booked('bea'),
             {'before': [('t1', 'rho', 'text', 'hello')]}),
            ('the unlisted secondary account posts', ['p', 'zed'], 'bea2', NAMES['bea'], booked('bea'), {'unlisted': True}),
            ('the unlisted sender has no username at all', ['bea', 'p'], 'ghost', NAMES['bea'], NOT_AUTO, {'unlisted': True}),
        ]
        self.matrix(cases, flags=(RULES,))

    def test_an_unlisted_borrower_counts_as_a_member_only_when_they_wrote(self):
        # Two borrowers, one of them unlisted but seen writing: the partner's slip needs the name to choose (two borrowers).
        got = self.in_group(['dan', 'p'], 'p', NAMES['bea'], flags=(RULES,), before=[('t1', 'bea', 'text', 'hello')])
        self.expect(got, booked('bea'), 'the name chooses between the listed and the seen borrower')
        got = self.in_group(['dan', 'p'], 'p', 'Zed Newpayer', flags=(RULES,), before=[('t1', 'bea', 'text', 'hello')])
        self.expect(got, held('PAYER_UNRESOLVED'), 'an unknown name between two borrowers')


class DirectTests(PeopleBase):
    """Rules 2, 3, 5 and 6 in direct chats: the webhook for any sender, the poll for a borrower's own chat."""

    def cases(self, cases, route='webhook', flags=(RULES,)):
        for label, who, payer, texts, want in cases:
            with self.subTest(label, route=route):
                self.expect(self.dm(who, payer, texts, route, flags=flags), want, label)

    def test_a_partner_slip_in_a_referrer_name_asks_unless_the_nickname_follows(self):
        for sender in ('p', 'q'):
            self.cases([
                (f'{sender}: the referrer name, no nickname', sender, NAMES['rho'], (), held('PAYER_NAME_REFERRER')),
                (f'{sender}: the referrer name, the borrower nickname follows', sender, NAMES['rho'], ('bea_main',), booked('bea')),
                (f'{sender}: the referrer name, the other referred borrower nickname follows', sender, NAMES['rho'], ('cal_main',), booked('cal')),
                (f'{sender}: the referrer name, the nickname of an unrelated borrower', sender, NAMES['rho'], ('dan_main',),
                 held('PAYER_NAME_REFERRER')),
                (f'{sender}: the referrer name, an unknown nickname', sender, NAMES['rho'], ('nobody_here',), held('PAYER_NAME_REFERRER')),
                (f'{sender}: the referrer name, the nickname comes a minute too late', sender, NAMES['rho'], (('bea_main', 90),),
                 held('PAYER_NAME_REFERRER')),
                (f'{sender}: a plain borrower name books as before', sender, NAMES['bea'], (), booked('bea')),
                (f'{sender}: another plain borrower', sender, NAMES['dan'], (), booked('dan')),
                (f'{sender}: no name that is known', sender, 'Zed Newpayer', (), held('PAYER_UNRESOLVED')),
                (f'{sender}: no name that is known, the nickname decides', sender, 'Zed Newpayer', ('bea_main',),
                 booked('bea', True, ('Zed Newpayer',))),
                (f'{sender}: unreadable, the nickname decides', sender, '', ('bea_main',), booked('bea')),
            ])

    def test_the_nickname_never_saves_the_referrer_name_on_the_borrower(self):
        got = self.dm('p', NAMES['rho'], ('bea_main',))
        self.assertEqual(got, booked('bea', True, None))

    def test_a_referrer_loop_or_a_shared_name_still_asks(self):
        self.cases([
            ('a loop member name', 'p', NAMES['lou'], (), held('PAYER_NAME_REFERRER')),
            ('a loop member name, the other member nickname', 'p', NAMES['lou'], ('lee_main',), booked('lee')),
            ('a self-referrer is not a referrer of anybody', 'p', NAMES['sam'], (), booked('sam')),
        ])
        self.fresh(RULES)
        self.m['borrowers'][1]['payer'] = NAMES['rho']      # bea is saved with the referrer name too
        self.direct('p', 'm1')
        self.value('m1', NAMES['rho'])
        self.work()
        self.expect(self.verdict('m1'), held('PAYER_NAME_REFERRER'), 'the referrer name is on two borrowers')
        self.fresh(RULES)
        self.m['borrowers'][3]['payer'] = NAMES['rho']      # an unrelated borrower is saved with the referrer name
        self.direct('p', 'm1')
        self.value('m1', NAMES['rho'])
        self.work()
        self.expect(self.verdict('m1'), held('PAYER_NAME_REFERRER'), 'the referrer name is also an unrelated borrower name')

    def test_the_referrer_direct_message_is_checked_again_before_the_proposal(self):
        self.dm('rho', NAMES['bea'])
        row = self.rows('m1')[0]
        self.assertEqual(receipt_borrower(self.config, row, self.j, self.m, self.identity)['id'], 'bea')
        self.m['borrowers'][1]['enabled'] = False
        with self.assertRaises(ReceiptInvalid):
            receipt_borrower(self.config, row, self.j, self.m, self.identity)

    def test_a_referrers_own_direct_message_is_never_automatic(self):
        for route in ('webhook', 'poll'):
            for sender in ('rho', 'rho2'):
                self.cases([
                    (f'{sender}: own name', sender, NAMES['rho'], (), NOT_AUTO),
                    (f'{sender}: the name of a referred borrower', sender, NAMES['bea'], (), NOT_AUTO),
                    (f'{sender}: no name that is known', sender, 'Zed Newpayer', (), NOT_AUTO),
                    (f'{sender}: unreadable', sender, '', (), NOT_AUTO),
                    (f'{sender}: the name of an unrelated borrower', sender, NAMES['dan'], (), NOT_AUTO),
                ], route)

    def test_a_referrer_who_refers_nobody_is_an_ordinary_borrower(self):
        self.cases([('a borrower with no referred borrower', 'dan', NAMES['dan'], (), booked('dan')),
                    ('a borrower referred by another', 'bea', NAMES['bea'], (), booked('bea')),
                    ('a self-referrer', 'sam', NAMES['sam'], (), booked('sam'))])

    def test_a_referrer_of_only_a_switched_off_borrower_is_still_a_referrer(self):
        # Rule 4: "a referrer is a borrower named in another borrower's referrer"; eve (switched off) names ann.
        self.cases([('the referrer name from a partner: ask', 'p', NAMES['ann'], (), NOT_AUTO),
                    ('the referrer own direct message: never automatic', 'ann', NAMES['ann'], (), NOT_AUTO)])

    def test_a_borrower_and_a_second_account_in_a_direct_chat(self):
        for route in ('webhook', 'poll'):
            self.cases([
                ('the borrower, own name', 'bea', NAMES['bea'], (), booked('bea')),
                ('the secondary account, own name', 'bea2', NAMES['bea'], (), booked('bea')),
                ('the secondary account, the referrer name: nothing is saved', 'bea2', NAMES['rho'], (), booked('bea')),
                ('the secondary account, a new name is saved on the borrower', 'bea2', 'Zed Newpayer', (), booked('bea', True, ('Zed Newpayer',))),
                ('another borrower', 'dan', NAMES['dan'], (), booked('dan')),
            ], route)

    def test_unknown_senders_are_asked_and_never_automatic(self):
        self.cases([
            ('a stranger, a borrower name', 'zed', NAMES['bea'], (), NOT_AUTO),
            ('a stranger, the referrer name', 'zed', NAMES['rho'], (), NOT_AUTO),
            ('a stranger, nothing known', 'zed', 'Zed Newpayer', (), held('PAYER_UNRESOLVED')),
            ('a switched-off borrower', 'eve', NAMES['eve'], (), NEVER_AUTO),
            ('a switched-off borrower naming an enabled one', 'eve', NAMES['bea'], (), NEVER_AUTO),
        ])
        self.assertNotEqual(self.dm('zed', NAMES['bea']), GONE, 'rule 9: it reaches the Review page')

    def test_our_own_accounts_never_send_a_slip(self):
        self.cases([('the service account by direct message', 'svc', NAMES['bea'], (), GONE)])

    def test_a_partner_without_the_switch_set_up_is_nobody(self):
        got = self.dm('q', NAMES['bea'], extra={'receipt_forwarder_partner_ids': []})
        self.expect(got, NOT_AUTO)


class FileAndUnreadTests(PeopleBase):
    """Rule 9: a slip sent as a file and a group nobody has read reach the Review page; our own accounts' files do not."""

    def test_a_file_in_a_group_reaches_the_review_page_from_every_sender(self):
        group = ['rho', 'bea']
        for kind in ('file', 'pdf'):
            for who in ('bea', 'bea2', 'rho', 'p', 'q', 'zed', 'eve', 'dan'):
                with self.subTest(kind=kind, sender=who):
                    got = self.in_group(group, who, '', kind=kind, flags=(RULES,))
                    self.assertEqual(got, held('RECEIPT_SENT_AS_FILE'))
                    self.assertEqual(self.extracted, [], 'a file is never read')

    def test_nothing_from_our_own_accounts_or_a_non_slip_file(self):
        for kind, who in (('file', 'svc'), ('file', 'biz'), ('pdf', 'svc'), ('zip', 'bea'), ('video', 'bea'), ('text', 'bea')):
            with self.subTest(kind=kind, sender=who):
                self.assertEqual(self.in_group(['rho', 'bea'], who, '', kind=kind, flags=(RULES,)), GONE)

    def test_a_file_without_the_switch_is_ignored_as_before(self):
        for who in ('bea', 'p', 'zed'):
            with self.subTest(sender=who):
                self.assertEqual(self.in_group(['rho', 'bea'], who, '', kind='file', flags=({**RULES, 'receipt_unhandled_review_enabled': False},)), GONE)

    def test_a_file_by_direct_message(self):
        for who in ('p', 'q', 'bea', 'rho', 'zed'):
            with self.subTest(sender=who):
                self.fresh(RULES)
                self.direct(who, 'm1', kind='file')
                self.work()
                self.assertEqual(self.verdict('m1'), held('RECEIPT_SENT_AS_FILE'))
                self.assertEqual(self.extracted, [])
        with self.subTest('switch off'):
            self.fresh({**RULES, 'receipt_unhandled_review_enabled': False})
            self.direct('p', 'm1', kind='file')
            self.work()
            self.assertEqual(self.verdict('m1'), GONE)
        with self.subTest('a borrower direct chat through the poll'):
            self.fresh(RULES)
            self.add_group(['bea'], [('m1', 'bea', 'file')])
            self.poll()
            self.assertEqual(self.verdict('m1'), held('RECEIPT_SENT_AS_FILE'))

    def test_a_file_from_our_service_account_by_direct_message_is_not_a_slip(self):
        # Rule 1: their messages are never slips.
        self.fresh(RULES)
        self.direct('svc', 'm1', kind='file')
        self.work()
        self.assertEqual(self.verdict('m1'), GONE)

    def test_an_unread_group_reaches_the_review_page(self):
        for label, listed, who, want in (('a partner posts in a group without a borrower', ['p', 'zed'], 'p', NOT_AUTO),
                                         ('a stranger posts in a group without a borrower', ['zed', 'q'], 'zed', NOT_AUTO),
                                         ('only a switched-off borrower', ['eve', 'p'], 'p', NOT_AUTO)):
            with self.subTest(label):
                got = self.in_group(listed, who, NAMES['bea'], flags=(RULES,))
                self.assertNotEqual(got, GONE)
                self.expect(got, want)
        with self.subTest('our own account alone posts'):
            self.assertEqual(self.in_group(['p', 'zed'], 'svc', NAMES['bea'], flags=(RULES,)), GONE)
        with self.subTest('without the switch the group is not read, as before'):
            self.assertEqual(self.in_group(['p', 'zed'], 'p', NAMES['bea'], flags=({**RULES, 'receipt_unhandled_review_enabled': False},)), GONE)
        with self.subTest('an unread group names the slip name for the Reviewer'):
            self.expect(self.in_group(['p', 'zed'], 'p', 'Zed Newpayer', flags=(RULES,)), held('PAYER_UNRESOLVED'))

    def test_a_file_from_a_known_borrower_keeps_who_sent_it(self):
        self.in_group(['rho', 'bea'], 'bea2', '', kind='file', flags=(RULES,))
        self.assertEqual(json.loads(self.rows('m1')[0]['result'])['sender_borrower_id'], 'bea')


class OutgoingTests(PeopleBase):
    """Rule 7: money leaving our own accounts is ignored, whoever's name is saved on a borrower; money coming in never is."""
    EXT = '555-5-55555-5'
    FLAGS = (RULES, OUTGOING)

    def slip_in_group(self, listed, who, payer, numbers, flags=FLAGS, holder_on=None, **extra):
        self.fresh(*flags, **extra)
        if holder_on:
            self.m['borrowers'][[b['id'] for b in self.m['borrowers']].index(holder_on)]['payer'] += '\n' + 'ทดลอง บัญชีเรา'
        self.add_group([*listed, 'p'] if 'p' not in listed else listed, [('m1', who, 'image')])
        self.poll()
        self.value('m1', payer, account_numbers=list(numbers))
        self.work()
        return self.verdict('m1')

    def test_a_transfer_from_our_account_is_ignored_in_every_chat(self):
        for numbers in ((OURS, self.EXT), (OURS, self.EXT, '111-1-11111-1')):
            for label, listed, who in (('borrower group', ['bea'], 'bea'), ('referrer group', ['rho', 'bea'], 'rho'), ('partner group', ['bea'], 'p'),
                                       ('second account', ['bea2'], 'bea2'), ('two borrowers', ['bea', 'dan'], 'p')):
                with self.subTest(label, numbers=numbers):
                    self.assertEqual(self.slip_in_group(listed, who, HOLDER, numbers), GONE)
        for who in ('p', 'q', 'bea', 'bea2', 'rho', 'zed'):
            with self.subTest('direct', sender=who):
                self.fresh(*self.FLAGS)
                self.direct(who, 'm1')
                self.value('m1', HOLDER, account_numbers=[OURS, self.EXT])
                self.work()
                self.assertEqual(self.verdict('m1'), GONE)

    def test_it_is_ignored_even_when_the_holder_name_is_saved_on_a_borrower(self):
        for holder_on in ('bea', 'rho', 'dan'):
            with self.subTest(holder_on):
                self.assertEqual(self.slip_in_group(['rho', 'bea', 'dan'][:2], 'bea', HOLDER, (OURS, self.EXT), holder_on=holder_on), GONE)
        self.fresh(*self.FLAGS)
        self.m['borrowers'][1]['payer'] = 'ทดลอง บัญชีเรา'
        self.direct('p', 'm1')
        self.value('m1', HOLDER, account_numbers=[OURS, self.EXT])
        self.work()
        self.assertEqual(self.verdict('m1'), GONE)

    def test_a_transfer_between_our_own_accounts_is_ignored(self):
        self.assertEqual(self.slip_in_group(['bea'], 'bea', HOLDER, (OURS, OTHER)), GONE)
        self.assertEqual(self.slip_in_group(['bea'], 'p', HOLDER, (OURS, OTHER)), GONE)

    def test_a_real_incoming_payment_is_never_ignored(self):
        cases = [
            ('the borrower account printed first, ours last', (self.EXT, OURS), NAMES['bea'], 'bea'),
            ('the holder name but money coming in (ours printed last)', (self.EXT, OURS), HOLDER, 'bea'),
            ('a masked sender number that happens to fit ours, the borrower name', (OURS, self.EXT), NAMES['bea'], 'bea'),
            ('a masked sender number that fits ours, the referrer name in the borrower group', (OURS, self.EXT), NAMES['rho'], 'rho'),
            ('the holder name unreadable', (OURS, self.EXT), 'ท***', 'bea'),
            ('a name that only nears the holder name', (OURS, self.EXT), 'กาวิณี บัญชีเรา', 'bea'),
            ('only one number printed', (OURS,), HOLDER, 'bea'),
        ]
        for label, numbers, payer, who in cases:
            with self.subTest(label):
                got = self.slip_in_group(['rho', 'bea'], who, payer, numbers)
                self.assertNotEqual(got, GONE, label)
                if 'holder' not in label and 'nears' not in label:
                    self.expect(got, booked('bea'), label)

    def test_the_holder_name_is_never_saved_on_a_borrower(self):
        # The same slip with the outgoing switch off: it is processed and the holder's name is not learned.
        got = self.slip_in_group(['bea'], 'bea', HOLDER, (OURS, self.EXT), flags=(RULES, {'receipt_outgoing_senders': HOLDERS}))
        self.assertEqual(got[:2], ('booked', 'bea'))
        self.assertIsNone(got[3], 'the holder name is no payer line of a borrower')

    def test_without_the_outgoing_switch_nothing_is_ignored(self):
        for flags in ((RULES,), (RULES, {'receipt_outgoing_ignore_enabled': False, 'receipt_outgoing_senders': HOLDERS})):
            with self.subTest(flags=len(flags)):
                self.assertNotEqual(self.slip_in_group(['bea'], 'bea', HOLDER, (OURS, self.EXT), flags=flags), GONE)

    def test_the_switch_is_independent_of_the_people_rules(self):
        self.assertEqual(self.slip_in_group(['bea'], 'bea', HOLDER, (OURS, self.EXT), flags=(AUTO, OUTGOING)), GONE)


class SecondReadTests(PeopleBase):
    """Rule 8: one careful second read of an unreadable or unmatched payer name, never told a name, used only when the
    amount, date, reference and account agree and the name fully matches exactly one borrower."""
    FLAGS = (RULES, SECOND)
    NEAR_BORROWER = 'ภาวิณี ตัวอย่างหนึ่ง'      # a Thai given name of four or more letters; ก for ภ is only 'near'
    NEAR_SLIP = 'กาวิณี ตัวอย่างหนึ่ง'

    def read(self, first, again, who='p', texts=(), flags=None, mid='m1', route='direct', listed=('bea', 'dan'), override=None, setup=None):
        """One slip read once as `first`; `again` is the second reader's payer name, an Exception, a dict or None (not asked)."""
        self.fresh(*(self.FLAGS if flags is None else flags))
        if setup:
            setup(self.m)
        if route == 'direct':
            self.direct(who, mid, texts)
        else:
            self.add_group(list(listed) if who in listed else [*listed, who], [(mid, who, 'image')])
            self.poll()
        value = self.value(mid, first)
        if isinstance(again, str):
            reply = dict(value, payer_name=again, **(override or {}))
        else:
            reply = again
        second = Mock(side_effect=reply if isinstance(reply, BaseException) else None, return_value=reply)
        self.work(second)
        return self.verdict(mid), second

    def used(self, mid='m1'):
        return json.loads(self.rows(mid)[0]['result'])

    def test_an_unreadable_or_unmatched_name_is_read_again_and_used_on_a_full_match(self):
        for first in ('', 'ท***', 'Zed Newpayer'):
            with self.subTest(first=first):
                got, second = self.read(first, NAMES['dan'])
                self.expect(got, booked('dan'))
                self.assertEqual(second.call_count, 1)
                state = self.used()
                self.assertEqual(state['second_read']['state'], 'used')
                self.assertEqual(state['receipt']['payer_name'], NAMES['dan'])
                self.assertEqual(state['payer_step'], 'name')

    def test_the_second_read_is_given_the_image_and_no_names(self):
        got, second = self.read('', NAMES['dan'])
        self.assertEqual(second.call_count, 1)
        args, kwargs = second.call_args
        self.assertEqual(kwargs, {})
        self.assertEqual(len(args), 2)
        self.assertIsInstance(args[1], bytes)
        text = repr(args[0])
        for name in [*NAMES.values(), *(IDS[k][1] for k in NAMES)]:
            self.assertNotIn(name, text, 'no borrower name or username reaches the second reader')
        self.assertEqual(got[:2], ('booked', 'dan'))

    def test_a_second_read_that_disagrees_on_any_fact_is_not_used(self):
        differences = {'amount': {'amount': '501.00'}, 'date': {'date': '2020-01-02'}, 'reference': {'reference': 'SYNOTHERREF1'},
                       'account': {'account_numbers': ['xxx-x-x3210-x']}, 'no account': {'account_numbers': ['999-9-99999-9']}}
        for label, override in differences.items():
            with self.subTest(label):
                got, second = self.read('Zed Newpayer', NAMES['dan'], override=override)
                self.assertEqual(second.call_count, 1)
                self.expect(got, held('PAYER_UNRESOLVED'))
                self.assertEqual(self.used()['second_read']['state'], 'differs')

    def test_a_second_name_that_is_not_one_full_match_is_not_used(self):
        def shared(book):
            book['borrowers'][3]['payer'] = NAMES['bea']   # dan shares bea's name
        cases = [('matches nobody', 'Zed Another', None), ('matches two borrowers', NAMES['bea'], shared), ('still unreadable', 'ท***', None),
                 ('empty', '', None), ('a switched-off borrower only', NAMES['eve'], None)]
        for label, name, setup in cases:
            with self.subTest(label):
                got, second = self.read('Zed Newpayer', name, setup=setup)
                self.assertEqual(second.call_count, 1)
                self.expect(got, NOT_AUTO)
                self.assertNotEqual(got[0], 'booked')

    def test_a_near_second_name_is_not_a_full_match(self):
        def thai(book):
            book['borrowers'][3]['payer'] = self.NEAR_BORROWER
        got, second = self.read('', self.NEAR_SLIP, setup=thai)
        self.assertEqual(second.call_count, 1)
        self.expect(got, held('PAYER_NAME_UNREADABLE'))
        got, second = self.read('', self.NEAR_BORROWER, setup=thai)
        self.expect(got, booked('dan'), 'the same borrower read exactly is used')

    def test_the_owner_sees_both_names_when_the_second_read_is_not_used(self):
        got, _ = self.read('Zed Newpayer', 'Zed Another')
        self.expect(got, held('PAYER_UNRESOLVED'))
        row = self.rows('m1')[0]
        text = held_text(row, None, 'English', self.m['accounts'], self.m['borrowers'])[1]
        self.assertIn('Zed Newpayer', text)
        self.assertIn('Zed Another', text)

    def test_a_failed_second_read_leaves_the_first_hold_and_is_not_repeated(self):
        for label, reply in (('an exception', RuntimeError('provider down')), ('no answer', {}), ('a dict without a name', {'amount': '1'})):
            with self.subTest(label):
                got, second = self.read('Zed Newpayer', reply)
                self.expect(got, held('PAYER_UNRESOLVED'))
                self.assertEqual(second.call_count, 1)
                row = self.rows('m1')[0]
                self.assertIn(json.loads(row['result'])['second_read']['state'], ('unavailable', 'differs'))
                again = Mock(return_value=dict(self.values['m1'], payer_name=NAMES['dan']))
                self.run_job_now(dict(row, status='PENDING', retry_after=0), again)
                self.assertEqual(again.call_count, 0, 'a slip is read a second time at most once')

    def test_a_slip_is_read_a_second_time_at_most_once_after_a_restart(self):
        self.fresh(*self.FLAGS)
        self.direct('p', 'm1')
        value = self.value('m1', 'Zed Newpayer')
        killed = Mock(side_effect=Crash)
        with self.assertRaises(Crash):
            self.work(killed)
        row = self.rows('m1')[0]
        self.assertEqual((row['status'], json.loads(row['result'])['second_read']['state']), ('PENDING', 'started'))
        after = Mock(return_value=dict(value, payer_name=NAMES['dan']))
        self.run_job_now(dict(row), after)
        self.assertEqual(after.call_count, 0, 'the read that was started is never repeated')
        self.assertEqual(self.extracted, ['m1'], 'nor is the first reading')
        self.expect(self.verdict('m1'), held('PAYER_UNRESOLVED'))

    def test_a_restart_in_a_group_job_does_not_read_again_either(self):
        self.fresh(*self.FLAGS)
        self.add_group(['bea', 'dan', 'p'], [('m1', 'p', 'image')])
        self.poll()
        value = self.value('m1', 'ท***')
        with self.assertRaises(Crash):
            self.work(Mock(side_effect=Crash))
        row = self.rows('m1')[0]
        again = Mock(return_value=dict(value, payer_name=NAMES['dan']))
        self.run_job_now(dict(row), again)
        self.assertEqual(again.call_count, 0)
        self.expect(self.verdict('m1'), held('PAYER_NAME_UNREADABLE'))
        self.assertEqual(json.loads(self.rows('m1')[0]['result'])['candidate_borrower_ids'], ['bea', 'dan'], 'the group evidence survives the restart')

    def test_the_second_read_is_not_asked_when_the_first_name_fits_a_borrower_or_several(self):
        def twins(book):
            book['borrowers'][3]['payer'] = NAMES['bea']
        for label, first, setup, want in (('one borrower', NAMES['dan'], None, booked('dan')),
                                           ('several borrowers matched', NAMES['bea'], twins, held('PAYER_UNRESOLVED'))):
            with self.subTest(label):
                got, second = self.read(first, NAMES['cal'], setup=setup)
                self.assertEqual(second.call_count, 0)
                self.expect(got, want)

    def test_the_second_read_is_not_asked_when_the_group_already_decides(self):
        cases = [('a partner in the borrower group', ['bea'], 'p', booked('bea', True, '*')),
                 ('the borrower in their group', ['bea'], 'bea', booked('bea', True, '*')),
                 ('the referrer in the referred borrower group', ['rho', 'bea'], 'rho', booked('bea', True, '*')),
                 ('the second account', ['bea2'], 'bea2', booked('bea', True, '*'))]
        for label, listed, who, want in cases:
            for first in ('', 'Zed Newpayer'):
                with self.subTest(label, first=first):
                    got, second = self.read(first, NAMES['dan'], who=who, route='group', listed=listed)
                    self.assertEqual(second.call_count, 0)
                    self.expect(got, want)
        with self.subTest('the other-borrower hold names a borrower, so it is not asked either'):
            got, second = self.read(NAMES['dan'], NAMES['bea'], who='p', route='group', listed=['bea'])
            self.assertEqual(second.call_count, 0)
            self.expect(got, held('PAYER_NAME_OTHER_BORROWER'))

    def test_the_second_read_is_not_asked_for_an_outgoing_transfer_and_may_reveal_one(self):
        self.fresh(RULES, SECOND, OUTGOING)
        self.direct('p', 'm1')
        self.value('m1', HOLDER, account_numbers=[OURS, '555-5-55555-5'])
        second = Mock()
        self.work(second)
        self.assertEqual((self.verdict('m1'), second.call_count), (GONE, 0))
        self.fresh(RULES, SECOND, OUTGOING)
        self.direct('p', 'm1')
        value = self.value('m1', 'ท***', account_numbers=[OURS, '555-5-55555-5'])
        second = Mock(return_value=dict(value, payer_name=HOLDER))
        self.work(second)
        self.assertEqual((self.verdict('m1'), second.call_count), (GONE, 1), 'the second read shows our own transfer: ignored')
        self.assertEqual(self.rows('m1')[0]['detail'], 'OUTGOING_TRANSFER')

    def test_the_second_read_needs_its_switch(self):
        got, second = self.read('Zed Newpayer', NAMES['dan'], flags=(RULES,))
        self.assertEqual(second.call_count, 0)
        self.expect(got, held('PAYER_UNRESOLVED'))
        got, second = self.read('Zed Newpayer', NAMES['dan'], flags=(SECOND, AUTO))   # without the people rules too
        self.assertEqual(second.call_count, 1)
        self.expect(got, booked('dan'))

    def test_a_second_name_in_a_referrer_name_or_for_an_unknown_sender_never_posts_alone(self):
        got, second = self.read('Zed Newpayer', NAMES['rho'])
        self.assertEqual(second.call_count, 1)
        self.expect(got, NOT_AUTO)
        self.assertNotEqual(got[0], 'booked')
        got, second = self.read('', NAMES['bea'], who='zed', route='group', listed=['rho', 'bea', 'zed'])
        self.assertEqual(second.call_count, 1)
        self.expect(got, NOT_AUTO)
        got, second = self.read('', NAMES['bea'], who='rho', route='direct')
        self.expect(got, NOT_AUTO)

    def test_a_second_name_must_name_a_candidate_of_the_group(self):
        got, second = self.read('', NAMES['cal'], who='p', route='group', listed=['bea', 'dan'])
        self.assertEqual(second.call_count, 1)
        self.expect(got, NOT_AUTO)
        got, second = self.read('', NAMES['dan'], who='p', route='group', listed=['bea', 'dan'])
        self.expect(got, booked('dan'))

    def test_the_same_name_twice_shows_one_name(self):
        got, _ = self.read('Zed Newpayer', 'Zed Newpayer')
        self.expect(got, held('PAYER_UNRESOLVED'))
        text = held_text(self.rows('m1')[0], None, 'English', self.m['accounts'], self.m['borrowers'])[1]
        self.assertNotIn('second read', text)


class ChangeTests(PeopleBase):
    """Membership or the book changing between the poll and the processing, and again before the proposal."""

    def polled(self, listed, who, payer, kind='image', flags=(RULES,), **extra):
        self.fresh(*flags, **extra)
        self.add_group([*listed, 'p'], [('m1', who, kind)])
        self.poll()
        if kind == 'image':
            self.value('m1', payer)

    def members(self, *keys):
        self.groups[0]['participants']['data'] = [peer('biz'), *(peer(k) for k in keys)]

    def test_a_group_that_changes_after_the_poll_is_asked_not_booked(self):
        changes = {
            'a second borrower joined': ('rho', ('rho', 'bea', 'cal', 'p'), None),
            'the borrower left': ('rho', ('rho', 'p'), None),
            'the borrower was replaced by another': ('rho', ('rho', 'dan', 'p'), None),
            'a partner posted and left': ('p', ('rho', 'bea'), None),
            'the borrower was switched off': ('rho', ('rho', 'bea', 'p'), lambda book: book['borrowers'][1].update(enabled=False)),
            'the referral was removed': ('rho', ('rho', 'bea', 'p'), lambda book: book['borrowers'][1].update(referrer=None)),
            'the borrower now refers the sender': ('rho', ('rho', 'bea', 'p'), lambda book: book['borrowers'][0].update(referrer='bea')),
            'a switched-off borrower joined': ('rho', ('rho', 'bea', 'eve', 'p'), None),
        }
        for label, (who, after, change) in changes.items():
            with self.subTest(label):
                self.polled(['rho', 'bea'], who, NAMES['rho'] if who == 'rho' else NAMES['bea'])
                self.assertEqual(self.rows('m1')[0]['status'], 'PENDING')
                self.members(*after)
                if change:
                    change(self.m)
                self.work()
                self.assertEqual(self.verdict('m1'), held('FORWARDED_BORROWER_CHANGED'))

    def test_a_group_that_did_not_change_for_the_slip_still_books(self):
        self.polled(['rho', 'bea'], 'rho', NAMES['rho'])
        self.members('p', 'bea', 'rho')          # only the order changed
        self.work()
        self.expect(self.verdict('m1'), booked('bea'))
        self.polled(['rho', 'bea'], 'p', NAMES['bea'])
        self.members('bea', 'p')                 # the referrer left: the one subject is the same borrower
        self.work()
        self.expect(self.verdict('m1'), booked('bea'))

    def test_two_borrowers_that_become_one_are_asked(self):
        self.polled(['bea', 'dan'], 'p', NAMES['dan'])
        self.members('bea', 'p')
        self.work()
        self.assertEqual(self.verdict('m1'), held('FORWARDED_BORROWER_CHANGED'))

    def test_the_unlisted_member_stays_a_member_after_the_poll(self):
        self.fresh(RULES)
        self.add_group(['p', 'zed'], [('t1', 'bea', 'text', 'hello'), ('m1', 'p', 'image')])
        self.poll()
        self.value('m1', NAMES['bea'])
        self.work()
        self.expect(self.verdict('m1'), booked('bea'))
        self.fresh(RULES)       # and one who is listed by the time of processing
        self.add_group(['p', 'zed'], [('t1', 'bea', 'text', 'hello'), ('m1', 'p', 'image')])
        self.poll()
        self.value('m1', NAMES['bea'])
        self.members('p', 'zed', 'bea')
        self.work()
        self.expect(self.verdict('m1'), booked('bea'))

    def test_an_account_unlinked_after_the_poll_is_never_booked(self):
        self.polled(['bea2'], 'bea2', NAMES['bea'])
        self.m['borrowers'][1]['linked'] = []
        self.work()
        self.assertNotEqual(self.verdict('m1')[:3], ('booked', 'bea', True))

    def test_a_linked_account_taken_by_another_borrower_after_the_poll_is_never_booked(self):
        self.polled(['bea2'], 'bea2', NAMES['bea'])
        self.m['borrowers'][3]['linked'] = ['bea_alt']
        self.work()
        self.assertNotEqual(self.verdict('m1')[:3], ('booked', 'bea', True))
        self.assertNotEqual(self.verdict('m1')[:3], ('booked', 'dan', True))

    def test_the_borrower_is_checked_again_before_the_proposal(self):
        # review_cycle.propose_validated asks receipt_borrower again for the same job; a changed group must not move the slip.
        self.polled(['rho', 'bea'], 'rho', NAMES['rho'])
        self.work()
        row = self.rows('m1')[0]
        self.assertEqual(row['status'], 'VALIDATED')
        self.assertEqual(receipt_borrower(self.config, row, self.j, self.m, self.identity)['id'], 'bea')
        self.members('rho', 'bea', 'cal', 'p')
        with self.assertRaises(ReceiptInvalid):
            receipt_borrower(self.config, row, self.j, self.m, self.identity)
        self.members('rho', 'dan', 'p')
        with self.assertRaises(ReceiptInvalid):
            receipt_borrower(self.config, row, self.j, self.m, self.identity)
        self.members('rho', 'bea', 'p')
        self.m['borrowers'][1]['enabled'] = False
        with self.assertRaises(ReceiptInvalid):
            receipt_borrower(self.config, row, self.j, self.m, self.identity)

    def test_a_candidate_job_is_checked_again_too(self):
        self.polled(['rho', 'bea', 'cal'], 'p', NAMES['bea'])
        self.work()
        row = self.rows('m1')[0]
        self.expect(self.verdict('m1'), booked('bea'))
        self.members('rho', 'bea', 'p')       # cal left: the group is now the referred borrower's alone
        with self.assertRaises(ReceiptInvalid):
            receipt_borrower(self.config, row, self.j, self.m, self.identity)

    def test_instagram_failing_to_list_the_group_holds_the_slip(self):
        self.polled(['rho', 'bea'], 'rho', NAMES['rho'])
        self.groups.clear()
        self.work()
        self.assertEqual(self.verdict('m1')[0], 'review')

    def test_the_switches_decide_by_the_job_not_by_the_present_config(self):
        # A job the people rules decided is not decided again by the old rules when the switch is later turned off.
        self.polled(['rho', 'bea'], 'rho', NAMES['rho'])
        self.config['receipt_people_rules_enabled'] = False
        self.work()
        self.assertNotEqual(self.verdict('m1')[:3], ('booked', 'rho', True))


class CopyTests(PeopleBase):
    """The forwarder sends one slip twice: to the business account by direct message (webhook) and into the group (poll)."""
    PICTURE = b'one synthetic slip picture'

    def both(self, listed, payer, order, same_bytes=True, flags=(RULES,), second=None, **extra):
        """The group copy 'g1' and the direct copy 'd1' of one slip, processed in `order`; returns {message id: verdict}."""
        self.fresh(*flags, **extra)
        self.add_group([*listed, 'p'], [('g1', 'p', 'image')], age=5)
        self.poll()
        self.direct('p', 'd1', stamp=self.now - 5 + 1)
        for mid in ('g1', 'd1'):
            self.value(mid, payer, reference='SYNONESLIP001')
            self.images[mid] = self.PICTURE if same_bytes else self.PICTURE + mid.encode()
        for mid in order:
            self.work(second, only={mid})
        return {mid: self.verdict(mid) for mid in ('g1', 'd1')}

    def test_one_slip_is_booked_once_whichever_copy_comes_first(self):
        for order in (('g1', 'd1'), ('d1', 'g1')):
            for same_bytes in (True, False):
                for label, listed, payer in (('the borrower name', ['bea'], NAMES['bea']), ('a plain borrower', ['dan'], NAMES['dan']),
                                             ('the referrer name in the borrower group', ['rho', 'bea'], NAMES['rho'])):
                    with self.subTest(label, order=order, same_bytes=same_bytes):
                        got = self.both(listed, payer, order, same_bytes)
                        automatic = [mid for mid, v in got.items() if v[0] == 'booked' and v[2] is True]
                        self.assertEqual(len(automatic), 1, f'one automatic booking, got {got}')
                        self.assertEqual([v for v in got.values() if v[0] == 'booked'][0][1], 'bea' if 'bea' in listed else 'dan')

    def test_the_direct_copy_of_a_referrer_slip_waits_for_the_group_copy(self):
        got = self.both(['rho', 'bea'], NAMES['rho'], ('g1', 'd1'), receipt_forwarder_dm_twin_wait_seconds=60)
        self.assertEqual(got['g1'], booked('bea'))
        self.assertEqual(got['d1'][0], 'duplicate')
        self.fresh(RULES, receipt_forwarder_dm_twin_wait_seconds=60)
        self.add_group(['rho', 'bea', 'p'], [('g1', 'p', 'image')], age=5)
        self.poll()
        self.direct('p', 'd1', stamp=self.now - 5 + 1)
        for mid in ('g1', 'd1'):
            self.value(mid, NAMES['rho'], reference='SYNONESLIP001')
            self.images[mid] = self.PICTURE
        self.work(only={'d1'})
        self.assertEqual(self.verdict('d1'), ('pending', 'RECEIPT_GROUP_TWIN_WAIT'), 'the direct copy waits, the group copy decides')
        self.work(only={'g1'})
        row = self.rows('d1')[0]
        self.run_job_now(dict(row, retry_after=0))
        self.assertEqual(self.verdict('g1'), booked('bea'))
        self.assertEqual(self.verdict('d1'), ('duplicate', 'RECEIPT_GROUP_TWIN'), 'the direct copy yields to the group copy')

    def test_two_held_copies_are_read_a_second_time_once(self):
        self.fresh(RULES, SECOND)
        self.add_group(['bea', 'dan', 'p'], [('g1', 'p', 'image')], age=5)
        self.poll()
        self.direct('p', 'd1', stamp=self.now - 5 + 1)
        calls = []

        def reader(_config, _image):
            calls.append(1)
            return dict(self.values['g1'], payer_name='Zed Another')
        for mid in ('g1', 'd1'):
            self.value(mid, 'ท***', reference='SYNONESLIP001')
            self.images[mid] = self.PICTURE
        self.work(Mock(side_effect=reader))
        self.assertEqual(len(calls), 1, 'one slip, one second read, whichever chat the copies came in')


class AdversarialTests(PeopleBase):
    """Data and group shapes the owner did not list but real books contain."""

    def test_a_chain_of_referrals_in_one_group_is_asked(self):
        # rho refers bea and bea refers cal; all three are in one group. The rule says the referrer's slip is the referred
        # borrower's, but bea is both referred (by rho) and a referrer (of cal): who the slip belongs to is not clear, so it is asked.
        self.fresh(RULES)
        self.m['borrowers'][2]['referrer'] = 'bea'
        book = self.m
        for label, who, payer in (('the first referrer, own name', 'rho', NAMES['rho']), ('the middle borrower, own name', 'bea', NAMES['bea']),
                                  ('a partner, the middle borrower name', 'p', NAMES['bea']), ('a partner, the first referrer name', 'p', NAMES['rho'])):
            with self.subTest(label):
                self.fresh(RULES)
                self.m = book
                self.add_group(['rho', 'bea', 'cal', 'p'], [('m1', who, 'image')])
                self.poll()
                self.value('m1', payer)
                self.work()
                self.expect(self.verdict('m1'), NOT_AUTO, label)

    def test_a_referrer_name_known_only_as_the_borrower_name_is_still_never_saved_on_the_borrower(self):
        # Rule 4: the referrer has no payer line yet, but the slip carries the name the app holds for the referrer.
        self.fresh(RULES)
        self.m['borrowers'][0]['payer'] = None
        self.m['borrowers'][0]['name_en'] = NAMES['rho']
        self.add_group(['rho', 'bea', 'p'], [('m1', 'p', 'image')])
        self.poll()
        self.value('m1', NAMES['rho'])
        self.work()
        self.assertEqual(self.verdict('m1'), booked('bea', True, None))

    def test_usernames_compare_without_case_or_at_sign(self):
        self.fresh(RULES, receipt_service_usernames=['@SVC_ACK'])
        self.m['borrowers'][1]['linked'] = ['@BEA_Alt']
        self.add_group(['bea2', 'p', 'svc'], [('m1', 'bea2', 'image'), ('m2', 'svc', 'image')])
        self.poll()
        self.value('m1', NAMES['bea'])
        self.value('m2', NAMES['bea'])
        self.work()
        self.assertEqual((self.verdict('m1'), self.verdict('m2')), (booked('bea'), GONE))

    def test_an_unclear_group_listing_never_lets_a_forwarded_slip_post_alone(self):
        def twice(book, groups):
            groups[0]['participants']['data'].append(peer('bea'))
        def same_name(book, groups):
            groups[0]['participants']['data'].append({'id': '9999', 'username': IDS['bea'][1]})
        for label, change in (('an id listed twice', twice), ('one username under two ids', same_name)):
            with self.subTest(label):
                self.fresh(RULES)
                self.add_group(['bea', 'p'], [('m1', 'p', 'image')])
                change(self.m, self.groups)
                self.poll()
                self.value('m1', NAMES['bea'])
                self.work()
                self.expect(self.verdict('m1'), NOT_AUTO, label)
        with self.subTest('the business account listed under another username'):
            self.fresh(RULES, receipt_group_account_username='other_business')
            self.add_group(['bea', 'p'], [('m1', 'p', 'image')])
            self.poll()
            self.value('m1', NAMES['bea'])
            self.work()
            self.expect(self.verdict('m1'), NOT_AUTO)

    def test_our_own_username_saved_as_a_borrower_account_is_still_nobody(self):
        # Rule 1 beats rule 2: a service or business username saved by mistake on a borrower is no member and sends no slip.
        for key in ('svc', 'biz'):
            with self.subTest(key):
                self.fresh(RULES)
                self.m['borrowers'][3]['linked'] = [IDS[key][1]]
                self.add_group(['bea', 'p', *(['svc'] if key == 'svc' else [])], [('m1', key, 'image')])
                self.poll()
                self.value('m1', NAMES['bea'])
                self.work()
                self.assertEqual(self.verdict('m1'), GONE)
        with self.subTest('and they are no subject of a partner slip'):
            self.fresh(RULES)
            self.m['borrowers'][3]['linked'] = ['svc_ack']
            self.add_group(['bea', 'p', 'svc'], [('m1', 'p', 'image')])
            self.poll()
            self.value('m1', NAMES['bea'])
            self.work()
            self.expect(self.verdict('m1'), booked('bea'))

    def test_a_partner_account_saved_on_a_borrower_is_still_a_forwarder(self):
        # Rule 3: a partner posting in another borrower's group is a forwarder, not that borrower's own slip.
        self.fresh(RULES)
        self.m['borrowers'][3]['linked'] = [IDS['p'][1]]
        self.add_group(['bea', 'p'], [('m1', 'p', 'image')])
        self.poll()
        self.value('m1', NAMES['bea'])
        self.work()
        self.assertEqual(self.verdict('m1')[:2], ('booked', 'bea'))

    def test_a_forwarded_slip_with_another_borrower_name_asks_even_from_a_referrer(self):
        self.matrix([
            ('the referrer posts an unrelated borrower name', ['rho', 'bea'], 'rho', NAMES['dan'], held('PAYER_NAME_OTHER_BORROWER')),
            ('a partner posts an unrelated borrower name', ['rho', 'bea'], 'p', NAMES['dan'], held('PAYER_NAME_OTHER_BORROWER')),
            ('a partner posts the name of the referrer other referred borrower', ['rho', 'bea'], 'p', NAMES['cal'],
             held('PAYER_NAME_OTHER_BORROWER')),
        ], flags=(RULES,))


class ConfigTests(unittest.TestCase):
    """The new switches are off in the template and each one refuses what it depends on."""

    def setUp(self):
        self.config = load_json(ROOT / 'config.example.json')

    def test_the_template_has_every_switch_off(self):
        for key in ('receipt_people_rules_enabled', 'receipt_unhandled_review_enabled', 'receipt_second_read_enabled'):
            self.assertIs(self.config[key], False)
        self.assertEqual((self.config['receipt_forwarder_partner_ids'], self.config['receipt_service_usernames']), ([], []))
        validate_config(self.config)

    def test_dependencies_and_types(self):
        # Only the checks of the new switches: the forwarding set-up they depend on is validated by its own tests.
        refused = (({'receipt_people_rules_enabled': 'yes'}, 'must be boolean'),
                   ({'receipt_unhandled_review_enabled': 1}, 'must be boolean'),
                   ({'receipt_second_read_enabled': 'true'}, 'must be boolean'),
                   ({'receipt_people_rules_enabled': True}, 'requires receipt_forwarding_enabled and payer_name_cutoff'),
                   ({'receipt_unhandled_review_enabled': True}, 'requires receipt_people_rules_enabled'),
                   ({'receipt_second_read_enabled': True}, 'requires payer_name_cutoff and the claude extraction provider'),
                   ({'receipt_second_read_enabled': True, 'payer_name_cutoff': CUTOFF}, 'claude extraction provider'),
                   ({'receipt_second_read_effort': 'max'}, 'low, medium or high'),
                   ({'receipt_service_usernames': 'svc'}, 'must be a list of names'),
                   ({'receipt_service_usernames': ['']}, 'must be a list of names'),
                   ({'receipt_forwarder_partner_ids': [1]}, 'must be a list of names'))
        for change, message in refused:
            with self.subTest(change), self.assertRaisesRegex(ConfigurationError, message):
                validate_config(dict(self.config, **change))


class PartnerDirectTests(PeopleBase):
    def test_a_partner_account_saved_on_a_borrower_is_a_forwarder_in_a_direct_chat_too(self):
        # Rule 3: a partner is always a forwarder, whatever a borrower row also claims.
        for route in ('webhook', 'poll'):
            with self.subTest(route):
                self.fresh(RULES)
                self.m['borrowers'][3]['linked'] = [IDS['p'][1]]
                if route == 'webhook':
                    self.direct('p', 'm1')
                else:
                    self.add_group(['p'], [('m1', 'p', 'image')])
                    self.poll()
                self.value('m1', NAMES['bea'])
                self.work()
                self.assertEqual(self.verdict('m1')[:2], ('booked', 'bea'))

    def test_a_chain_in_one_group_is_asked_from_every_sender(self):
        for who in ('rho', 'bea', 'p'):
            with self.subTest(who):
                self.fresh(RULES)
                self.m['borrowers'][2]['referrer'] = 'bea'
                self.add_group(['rho', 'bea', 'cal', 'p'], [('m1', who, 'image')])
                self.poll()
                self.value('m1', NAMES['cal'])
                self.work()
                self.expect(self.verdict('m1'), NOT_AUTO)


class RecheckAndReprocessTests(PeopleBase):
    """The R119 recheck and the R151 reprocess decide by the people rules too, so a newly switched-on referrer's slip is the
    group borrower's payment and a stranger's is still asked."""

    def ignored_first(self, listed, who, kind='image'):
        # Before the rules and before the payer-name cutoff the poll recorded the slip as IGNORED (nobody was eligible).
        self.fresh(RULES)
        self.m['borrowers'][0]['enabled'] = False
        self.add_group(listed, [('m1', who, kind)])
        old = {k: v for k, v in self.config.items() if k not in ('payer_name_cutoff', 'receipt_people_rules_enabled', 'receipt_unhandled_review_enabled')}
        scan(old, self.api, self.m, self.j, self.now + 1)
        self.assertEqual(dict(self.j.db.execute('SELECT message_id,outcome FROM conversation_poll_messages').fetchall()), {'m1': 'IGNORED'})
        self.assertEqual(self.rows('m1'), [])
        self.m['borrowers'][0]['enabled'] = True

    def test_recheck_turns_a_newly_enabled_referrer_slip_into_the_group_borrower_payment(self):
        self.ignored_first(['rho', 'bea'], 'rho')
        result = scan(self.config, self.api, self.m, self.j, self.now + 3600, recheck={'usernames': {IDS['rho'][1]}})
        self.assertEqual((result['recheck_jobs'], result['recheck_errors']), (1, 0))
        self.assertEqual(self.j.db.execute("SELECT outcome FROM conversation_poll_messages WHERE message_id='m1'").fetchone()[0], 'FORWARDED')
        self.value('m1', NAMES['rho'])
        self.work()
        self.expect(self.verdict('m1'), booked('bea'))

    def test_recheck_asks_when_two_borrowers_are_left_and_never_books_a_stranger(self):
        self.ignored_first(['rho', 'bea', 'cal'], 'rho')
        scan(self.config, self.api, self.m, self.j, self.now + 3600, recheck={'usernames': {IDS['rho'][1]}})
        self.value('m1', NAMES['rho'])
        self.work()
        self.expect(self.verdict('m1'), held('PAYER_UNRESOLVED'))

    def test_reprocess_gives_the_same_answer_as_the_poll(self):
        from mw_integration_agent.conversation_poll import reprocess_ignored
        for who, listed, want in (('rho', ['rho', 'bea'], booked('bea')), ('zed', ['rho', 'bea', 'zed'], NOT_AUTO), ('p', ['rho', 'bea'], booked('bea'))):
            with self.subTest(who):
                self.ignored_first(listed, who)
                result = reprocess_ignored(self.config, self.api, self.m, self.j.db, 'conversation-1', None, self.now + 3600)
                self.assertEqual((result['status'], result['jobs']), ('ok', 1), result)
                self.value('m1', NAMES['rho'] if who != 'zed' else NAMES['bea'])
                self.work()
                self.expect(self.verdict('m1'), want)
                self.assertEqual(reprocess_ignored(self.config, self.api, self.m, self.j.db, 'conversation-1', None, self.now + 7200)['jobs'], 0)

    def test_reprocess_refuses_a_group_the_poll_would_not_scan(self):
        from mw_integration_agent.conversation_poll import reprocess_ignored
        self.fresh(RULES)
        self.add_group(['p', 'zed'], [('m1', 'zed', 'image')])
        self.assertEqual(reprocess_ignored(self.config, self.api, self.m, self.j.db, 'conversation-1', None, self.now + 60)['status'], 'not_eligible')


class DesignatedLearningTests(PeopleBase):
    """A Reviewer's named borrower: the holder of our own cash account, another borrower and the referrer are never learned."""
    HOLDERS = list(HOLDERS.values())

    def learning(self, name, borrower_id='bea', holders=(), setup=None):
        from mw_integration_agent.receipt_identity import designated_learning
        self.fresh(RULES)
        if setup:
            setup(self.m)
        book = self.m
        return designated_learning(next(b for b in book['borrowers'] if b['id'] == borrower_id), name, book, holders)

    def test_a_new_name_is_learned_and_a_holder_name_never(self):
        change, reason = self.learning('Zed Newpayer', holders=self.HOLDERS)
        self.assertEqual((change['after'].split('\n')[-1], reason), ('Zed Newpayer', None))
        self.assertEqual(self.learning(HOLDER, holders=self.HOLDERS), (None, 'PAYER_NAME_OUR_ACCOUNT'))
        self.assertEqual(self.learning('ทดลอง บัญชีเรา', holders=self.HOLDERS), (None, 'PAYER_NAME_OUR_ACCOUNT'))
        self.assertIsNone(self.learning(HOLDER)[1], 'without holders configured nothing is known')

    def test_another_borrower_and_the_referrer_are_never_learned(self):
        self.assertEqual(self.learning(NAMES['dan']), (None, 'PAYER_NAME_OTHER_BORROWER'))
        self.assertEqual(self.learning(NAMES['rho']), (None, 'PAYER_NAME_OTHER_BORROWER'))

    def test_the_referrer_name_held_only_as_the_borrower_name_is_never_learned(self):
        def only_name(book):
            book['borrowers'][0]['payer'] = None
            book['borrowers'][0]['name_en'] = NAMES['rho']
        change, reason = self.learning(NAMES['rho'], setup=only_name)
        self.assertIsNone(change, 'a referrer name is never saved on the borrower')

    def test_the_process_reports_why_and_learns_nothing_for_a_designated_holder_slip(self):
        self.fresh(RULES, receipt_hold_designation_enabled=True, receipt_hold_designation_learn_enabled=True, **{'receipt_outgoing_senders': HOLDERS})
        self.direct('zed', 'm1')
        self.value('m1', HOLDER)
        with self.j.db:
            self.j.db.execute('UPDATE receipt_jobs SET result=? WHERE message_id=?',
                              (json.dumps({'designated_borrower_id': 'bea', 'designated_by': 'p', 'designated_message': 'in'}), 'm1'))
        with patch('mw_integration_agent.hold_reply.audit_not_learned') as audit:
            self.work()
        self.expect(self.verdict('m1'), booked('bea', True, None))
        self.assertEqual(audit.call_args.args[3], 'PAYER_NAME_OUR_ACCOUNT')


class WebhookFileTests(PeopleBase):
    def payload(self, attachments):
        now = time.time()
        return {'object': 'instagram', 'entry': [{'id': '123', 'messaging': [
            {'sender': {'id': '456'}, 'recipient': {'id': '123'}, 'timestamp': now * 1000,
             'message': {'mid': 'm1', 'text': '', 'attachments': attachments}}]}]}

    def test_a_file_is_kept_without_its_address_and_other_types_are_dropped(self):
        from mw_integration_agent.webhook import extract_messages
        image = {'type': 'image', 'payload': {'url': 'https://scontent.fbcdn.net/image'}}
        file = {'type': 'file', 'payload': {'url': 'https://scontent.fbcdn.net/secret-file-address'}}
        audio = {'type': 'audio', 'payload': {'url': 'https://scontent.fbcdn.net/audio'}}
        for label, given, want in (('file only', [file], [{'type': 'file', 'url': ''}]), ('image and file', [image, file, audio],
                                   [{'type': 'image', 'url': 'https://scontent.fbcdn.net/image'}, {'type': 'file', 'url': ''}]),
                                   ('audio only', [audio], []), ('file without payload', [{'type': 'file'}], [{'type': 'file', 'url': ''}]),
                                   ('not a dict', ['file', None], [])):
            with self.subTest(label):
                messages = extract_messages(self.payload(given), '123')
                self.assertEqual(messages[0]['attachments'], want)
                self.assertNotIn('secret-file-address', json.dumps(messages))

    def test_the_journal_makes_a_file_wait_with_the_switch_and_ignores_it_without(self):
        self.fresh(RULES)
        self.direct('p', 'm1', kind='file')
        self.assertEqual([(r['status'], r['detail'], r['url']) for r in self.rows('m1')], [('PENDING', 'RECEIPT_SENT_AS_FILE', '')])
        self.fresh(AUTO)
        self.direct('p', 'm1', kind='file')
        self.assertEqual([(r['status'], r['detail']) for r in self.rows('m1')], [('IGNORED', '')])
        self.fresh({**RULES, 'receipt_unhandled_review_enabled': False})
        self.direct('p', 'm1', kind='file')
        self.assertEqual([r['status'] for r in self.rows('m1')], ['IGNORED'])


class FileJobTests(PeopleBase):
    """A file by direct message waits for the worker: Reviewer unless it came from our own account; a lookup failure shows it."""

    def run_images(self, masters_side):
        from mw_integration_agent.receipt_run import images
        directory = Mock(identity=self.identity)
        with patch('mw_integration_agent.receipt_run.controls', return_value=self.config), \
                patch('mw_integration_agent.receipt_run.masters', side_effect=masters_side):
            images(self.j, 'config', 'catalogue', directory, 5)

    def test_a_file_waits_while_the_masters_are_unavailable_then_reaches_the_reviewer(self):
        self.fresh(RULES)
        self.direct('p', 'm1', kind='file')
        self.run_images([RuntimeError('masters down')])
        row = self.rows('m1')[0]
        self.assertEqual((row['status'], row['detail'], row['attempts']), ('PENDING', 'RECEIPT_SENT_AS_FILE', 0))
        self.assertGreater(row['retry_after'], time.time())
        self.run_images([self.m])
        self.assertEqual(self.verdict('m1')[1], 'RECEIPT_SENT_AS_FILE', 'not yet due')
        self.assertEqual(self.rows('m1')[0]['status'], 'PENDING')
        with self.j.db:
            self.j.db.execute('UPDATE receipt_jobs SET retry_after=0')
        self.run_images([self.m])
        self.assertEqual(self.verdict('m1'), held('RECEIPT_SENT_AS_FILE'))
        self.assertEqual(self.extracted, [])

    def test_our_own_account_file_is_nothing_and_a_failed_lookup_shows_it(self):
        for who, want in (('svc', GONE), ('zed', held('RECEIPT_SENT_AS_FILE')), ('bea', held('RECEIPT_SENT_AS_FILE'))):
            with self.subTest(who):
                self.fresh(RULES)
                self.direct(who, 'm1', kind='file')
                self.work()
                self.assertEqual(self.verdict('m1'), want)
        with self.subTest('the sender lookup fails'):
            self.fresh(RULES)
            self.direct('svc', 'm1', kind='file')
            self.groups.clear()          # the directory knows nobody: SenderUnbound
            self.work()
            self.assertEqual(self.verdict('m1'), held('RECEIPT_SENT_AS_FILE'))
        with self.subTest('a file job decided after the switch was turned off is still shown'):
            self.fresh(RULES)
            self.direct('zed', 'm1', kind='file')
            self.config['receipt_people_rules_enabled'] = False
            self.config['receipt_unhandled_review_enabled'] = False
            self.work()
            self.assertEqual(self.verdict('m1'), held('RECEIPT_SENT_AS_FILE'))

    def test_a_file_never_spends_an_attempt_or_calls_the_reader(self):
        self.fresh(RULES, **SECOND)
        self.direct('p', 'm1', kind='file')
        second = Mock()
        self.work(second)
        self.assertEqual((self.extracted, second.call_count, self.rows('m1')[0]['attempts']), ([], 0, 0))


class HoldTextAndAppTests(designation.DesignationBase):
    """The hold texts, the Review page and the Reply handling of PAYER_NAME_REFERRER and RECEIPT_SENT_AS_FILE."""
    ENGLISH, THAI = 'English', 'ไทย'

    def text(self, language, **kw):
        return held_text(self.job(), None, language, self.master['accounts'], self.master['borrowers'], **kw)[1]

    def test_each_hold_reads_its_reason_in_both_languages(self):
        from mw_integration_agent.receipt_hold import REASONS
        for code, result in (('PAYER_NAME_REFERRER', {'extraction': designation.extraction(), 'payer_candidates': ['ken', 'kathy']}),
                             ('RECEIPT_SENT_AS_FILE', {})):
            self.hold(code, result)
            for index, language in enumerate((self.ENGLISH, self.THAI)):
                with self.subTest(code, language=language):
                    body = self.text(language)
                    self.assertIn(REASONS[code][index].lower() if index == 0 else REASONS[code][index], body.lower() if index == 0 else body)
                    self.assertNotIn(REASONS['PAYER_UNRESOLVED'][index], body)
                    self.assertNotIn('None', body)
        self.hold('PAYER_NAME_REFERRER', {'extraction': designation.extraction(), 'payer_candidates': ['ken', 'kathy']})
        self.assertIn('Possible borrowers', self.text(self.ENGLISH))
        self.assertIn('ผู้กู้ที่เป็นไปได้', self.text(self.THAI))

    def test_the_nickname_tip_is_left_out_of_a_referrer_own_message(self):
        base = {'extraction': designation.extraction(), 'payer_candidates': ['ken', 'kathy']}
        self.hold('PAYER_NAME_REFERRER', base)
        self.assertIn('nickname', self.text(self.ENGLISH))
        self.hold('PAYER_NAME_REFERRER', dict(base, review_required=True))
        self.assertNotIn('nickname', self.text(self.ENGLISH))
        self.assertNotIn('ชื่อเล่น', self.text(self.THAI))

    def test_a_file_hold_does_not_invite_a_name_reply(self):
        self.hold('RECEIPT_SENT_AS_FILE', {})
        for language in (self.ENGLISH, self.THAI):
            self.assertNotIn('Possible borrowers', self.text(language))
        body = self.text(self.ENGLISH, designation=False)
        self.assertIn('Open the chat', body)

    def test_the_review_page_shows_both_holds(self):
        from types import SimpleNamespace
        from mw_integration_agent.review_app import hold_item
        run = SimpleNamespace(config=dict(self.config, review_app_answers_enabled=True), db=self.j.db)
        live = dict(self.master)
        self.hold('PAYER_NAME_REFERRER', {'extraction': designation.extraction(), 'payer_candidates': ['ken', 'kathy']})
        item = hold_item(run, self.job(), live, designation.NOW)
        self.assertEqual((item['kind'], item['payload']['facts']['reason']), ('hold', 'PAYER_NAME_REFERRER'))
        self.assertIn('designate', item['payload']['codes'])
        self.assertEqual(item['payload']['facts']['candidateIds'], ['ken', 'kathy'])
        self.hold('RECEIPT_SENT_AS_FILE', {'sender_borrower_id': 'ken'})
        item = hold_item(run, self.job(), live, designation.NOW)
        self.assertEqual((item['payload']['facts']['reason'], item['payload']['codes'], item['payload']['designationOpen']),
                         ('RECEIPT_SENT_AS_FILE', ['reject'], False))
        self.assertEqual(item['payload']['facts']['borrowerId'], 'ken', 'the Reviewer sees who sent the file')
        self.assertTrue(item['payload']['notice']['en'])
        self.assertTrue(item['payload']['notice']['th'])

    def test_a_name_reply_designates_a_referrer_hold_and_a_file_hold_takes_only_reject(self):
        self.hold('PAYER_NAME_REFERRER', {'extraction': designation.extraction(), 'payer_candidates': ['ken', 'kathy'], 'review_required': True})
        self.assertEqual(self.decide(message_id='in-1'), designation.DESIGNATED)
        result = self.result()
        self.assertEqual((result['designated_borrower_id'], result['review_required']), ('ken', True))
        # The Reviewer named the borrower, so the slip is no longer a referrer's message that nobody checked.
        from mw_integration_agent.review_cycle import automatic_payment
        proposal = {'action': 'Lump Sum'}
        config = dict(self.config, receipt_auto_payment_enabled=True, receipt_auto_payment_cutoff='1970-01-01T00:00:00+00:00')
        self.assertTrue(automatic_payment(config, dict(self.job(), created_at=designation.NOW), proposal))
        self.hold('RECEIPT_SENT_AS_FILE', {})
        self.assertEqual(self.decide(message_id='in-2'), 'HOLD_REJECT_REQUIRED')
        self.assertEqual(self.job()['status'], 'REVIEW')
        self.assertEqual(self.decide(text='Reject', message_id='in-3'), 'HOLD_REJECTED')
        self.assertEqual(self.job()['status'], 'REJECTED')


LEGACY = {
    'borrower in a group': ('booked', 'bea', True, None),
    'borrower in a group, the referrer name': ('booked', 'bea', True, ('Rho Referrer',)),
    'partner, one borrower': ('booked', 'bea', True, None),
    'partner, one borrower, new name': ('booked', 'bea', True, ('Zed Newpayer',)),
    'partner, one borrower, the referrer name': ('booked', 'rho', True, None),
    'partner, two borrowers, the name chooses': ('booked', 'dan', True, None),
    'partner, two borrowers, unknown name': ('review', 'PAYER_UNRESOLVED'),
    'partner, two borrowers, unreadable': ('review', 'PAYER_NAME_UNREADABLE'),
    'second partner': ('booked', 'bea', False, None),
    'referrer in the referred borrower group': ('booked', 'rho', True, None),
    'referrer in the referred borrower group, the borrower name': ('booked', 'rho', True, ('Bea Borrower',)),
    'stranger': ('booked', 'bea', False, None),
    'stranger, no name': ('review', 'PAYER_UNRESOLVED'),
    'service account listed, a partner posts': ('booked', 'bea', False, None),
    'service account posts': ('booked', 'bea', False, None),
    'secondary account only': ('none',),
    'both accounts, the secondary posts': ('booked', 'bea', False, None),
    'switched-off borrower posts': ('review', 'PAYER_UNRESOLVED'),
    'unlisted borrower posts': ('booked', 'bea', True, None),
    'file in a group': ('none',),
    'unread group': ('none',),
    'partner, the referrer name by direct message': ('booked', 'rho', True, None),
    'partner, the referrer name and a nickname': ('booked', 'rho', True, None),
    'partner, a plain name by direct message': ('booked', 'dan', True, None),
    'second partner by direct message': ('none',),
    'referrer, own direct message': ('booked', 'rho', True, None),
    'referrer, the referred name, own direct message': ('booked', 'rho', True, ('Bea Borrower',)),
    'borrower direct message': ('booked', 'bea', True, None),
    'secondary account direct message': ('none',),
    'borrower direct message through the poll': ('booked', 'bea', True, None),
    'stranger direct message': ('none',),
    'service account direct message': ('none',),
    'file by direct message': ('none',),
    'unreadable by direct message, no second read': ('review', 'PAYER_NAME_UNREADABLE'),
    'unknown by direct message, no second read': ('review', 'PAYER_UNRESOLVED')
}


class SwitchesOffTests(PeopleBase):
    """Rule 10: with the new switches off every answer is what the code before R234 gave (the table was recorded by running these
    scenarios on the untouched tree). The outgoing-transfer rule has its own switch and is tested in OutgoingTests."""
    OFF = (AUTO,)

    def scenarios(self):
        off = self.OFF
        group = lambda *a, **k: (lambda: self.in_group(*a, flags=off, **k))
        direct = lambda *a, **k: (lambda: self.dm(*a, flags=off, **k))
        return {
            'borrower in a group': group(['bea', 'p'], 'bea', NAMES['bea']),
            'borrower in a group, the referrer name': group(['bea', 'p'], 'bea', NAMES['rho']),
            'partner, one borrower': group(['bea', 'p'], 'p', NAMES['bea']),
            'partner, one borrower, new name': group(['bea', 'p'], 'p', 'Zed Newpayer'),
            'partner, one borrower, the referrer name': group(['rho', 'bea', 'p'], 'p', NAMES['rho']),
            'partner, two borrowers, the name chooses': group(['bea', 'dan', 'p'], 'p', NAMES['dan']),
            'partner, two borrowers, unknown name': group(['bea', 'dan', 'p'], 'p', 'Zed Newpayer'),
            'partner, two borrowers, unreadable': group(['bea', 'dan', 'p'], 'p', 'ท***'),
            'second partner': group(['bea', 'p'], 'q', NAMES['bea']),
            'referrer in the referred borrower group': group(['rho', 'bea', 'p'], 'rho', NAMES['rho']),
            'referrer in the referred borrower group, the borrower name': group(['rho', 'bea', 'p'], 'rho', NAMES['bea']),
            'stranger': group(['bea', 'p', 'zed'], 'zed', NAMES['bea']),
            'stranger, no name': group(['bea', 'p', 'zed'], 'zed', 'Zed Newpayer'),
            'service account listed, a partner posts': group(['bea', 'svc', 'p'], 'p', NAMES['bea']),
            'service account posts': group(['bea', 'svc', 'p'], 'svc', NAMES['bea']),
            'secondary account only': group(['bea2', 'p'], 'bea2', NAMES['bea']),
            'both accounts, the secondary posts': group(['bea', 'bea2', 'p'], 'bea2', NAMES['bea']),
            'switched-off borrower posts': group(['bea', 'eve', 'p'], 'eve', NAMES['eve']),
            'unlisted borrower posts': group(['p', 'zed'], 'bea', NAMES['bea'], unlisted=True),
            'file in a group': group(['bea', 'p'], 'bea', '', kind='file'),
            'unread group': group(['p', 'zed'], 'p', NAMES['bea']),
            'partner, the referrer name by direct message': direct('p', NAMES['rho']),
            'partner, the referrer name and a nickname': direct('p', NAMES['rho'], ('bea_main',)),
            'partner, a plain name by direct message': direct('p', NAMES['dan']),
            'second partner by direct message': direct('q', NAMES['dan']),
            'referrer, own direct message': direct('rho', NAMES['rho']),
            'referrer, the referred name, own direct message': direct('rho', NAMES['bea']),
            'borrower direct message': direct('bea', NAMES['bea']),
            'secondary account direct message': direct('bea2', NAMES['bea']),
            'borrower direct message through the poll': direct('bea', NAMES['bea'], route='poll'),
            'stranger direct message': direct('zed', NAMES['bea']),
            'service account direct message': direct('svc', NAMES['bea']),
            'file by direct message': direct('p', '', kind='file'),
            'unreadable by direct message, no second read': direct('p', 'ท***'),
            'unknown by direct message, no second read': direct('p', 'Zed Newpayer'),
        }

    def snapshot(self):
        return {label: run() for label, run in self.scenarios().items()}

    def test_every_scenario_is_as_before(self):
        got = self.snapshot()
        self.assertEqual(sorted(got), sorted(LEGACY), 'the recorded table covers the same scenarios')
        for label, verdict in got.items():
            with self.subTest(label):
                self.assertEqual(verdict, LEGACY[label])

    def test_the_second_read_alone_works_without_the_people_rules_and_never_without_its_switch(self):
        self.fresh(AUTO)
        self.direct('p', 'm1')
        self.value('m1', 'Zed Newpayer')
        second = Mock()
        self.work(second)
        self.assertEqual(second.call_count, 0)
