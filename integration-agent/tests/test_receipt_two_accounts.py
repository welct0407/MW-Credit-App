"""R235: every slip needs a from and a to account, else one second reading at higher resolution, else a Reviewer.

Synthetic names and accounts only; no network. The worker, journal and book are those of test_receipt_people.
"""
import io
import json
import unittest
from unittest.mock import Mock, patch

from PIL import Image

from mw_integration_agent import receipt_image, receipt_provider_claude as claude, receipt_provider_gemini as gemini
from mw_integration_agent.config import ConfigurationError, load_json, validate_config
from mw_integration_agent.hold_reply import DESIGNATION_REASONS
from mw_integration_agent.receipt_hold import held_text
from mw_integration_agent.receipt_rules import two_accounts
from mw_integration_agent.receipt_run import process
from test_config import ROOT
from test_receipt_people import (GONE, HOLDER, NAMES, OTHER, OURS, OUTGOING, RULES, SECOND, Crash, PeopleBase, booked, held)

ON = {'receipt_two_accounts_enabled': True}
FLAGS = (RULES, SECOND, OUTGOING, ON)
EXT = '555-5-55555-5'
EXT2 = '444-4-44444-4'
UNREAD, OWN = held('ACCOUNTS_UNREADABLE'), held('OWN_ACCOUNT_SENDER')


class TwoAccountsBase(PeopleBase):
    def read(self, payer, sender, recipient, again=None, who='bea', listed=('bea',), flags=FLAGS, route='group', numbers=None, **extra):
        """One slip read as from `sender` to `recipient`; `again` overrides that reading for the second one (or an Exception)."""
        self.fresh(*flags)
        if route == 'group':
            self.add_group([*listed, 'p'], [('m1', who, 'image')])
            self.poll()
        else:
            self.direct(who, 'm1')
        found = [n for n in (sender, recipient) if n] if numbers is None else numbers
        value = self.value('m1', payer, from_account=sender, to_account=recipient, account_numbers=found, **extra)
        if isinstance(again, BaseException):
            second = Mock(side_effect=again)
        else:
            second = Mock(return_value={**value, **(again or {})})
        self.work(second)
        return self.verdict('m1'), second.call_count

    def saved(self):
        return json.loads(self.rows('m1')[0]['result'])


class DirectionTests(TwoAccountsBase):
    def test_a_slip_with_both_accounts_is_read_once_and_goes_on_as_usual(self):
        cases = [('own payment', NAMES['bea'], EXT, OURS, 'bea', booked('bea')), ('the referrer pays', NAMES['rho'], EXT, OURS, 'rho', booked('bea')),
                 ('our own transfer out', HOLDER, OURS, EXT, 'p', GONE), ('between our accounts', HOLDER, OURS, OTHER, 'p', GONE),
                 ('the holder pays from an outside account', HOLDER, EXT, OURS, 'p', booked('bea'))]
        for label, payer, sender, recipient, who, want in cases:
            with self.subTest(label):
                got, reads = self.read(payer, sender, recipient, who=who, listed=('rho', 'bea') if who == 'rho' else ('bea',))
                self.expect(got, want, label)
                self.assertEqual(reads, 0)

    def test_only_the_to_account_can_receive_the_money(self):
        got, reads = self.read(NAMES['bea'], EXT, EXT2, numbers=[EXT, EXT2, OURS])
        self.assertEqual((got, reads), (held('RECIPIENT_UNKNOWN_OR_AMBIGUOUS'), 0))
        got, reads = self.read(NAMES['bea'], EXT, OURS, numbers=[EXT, OURS, OTHER])
        self.assertEqual((got, reads), (booked('bea'), 0), 'another printed number of ours no longer makes it ambiguous')

    def test_r242_both_audited_readings_name_the_slip(self):
        self.fresh(*FLAGS);self.add_group(['bea', 'p'], [('m1', 'bea', 'image')]);self.poll()
        value = self.value('m1', NAMES['bea'], from_account='', to_account=OURS, account_numbers=[OURS])
        with patch('mw_integration_agent.receipt_run.extract', return_value=value) as first, \
                patch('mw_integration_agent.receipt_run.second_read', return_value={**value, 'from_account': EXT}) as second:
            process(self.j.pending()[0], self.j, self.config, self.m, fetch=lambda _url: (b'image', 'digest'), identity_reader=self.identity)
        job = self.rows('m1')[0]['id']
        self.assertEqual((first.call_args.kwargs, second.call_args.kwargs), ({'job_id': job}, {'job_id': job}))
        self.expect(self.verdict('m1'), booked('bea'))

    def test_a_missing_side_is_read_again_and_filled(self):
        for label, payer, sender, recipient, again, want in (
                ('from missing, a payment', NAMES['bea'], '', OURS, {'from_account': EXT}, booked('bea')),
                ('to missing, a payment', NAMES['bea'], EXT, '', {'to_account': OURS}, booked('bea')),
                ('both missing', NAMES['bea'], '', '', {'from_account': EXT, 'to_account': OURS}, booked('bea')),
                ('the same number on both sides', NAMES['bea'], OURS, OURS, {'from_account': EXT}, booked('bea')),
                ('too masked to compare', NAMES['bea'], 'xxx-x-xx12x-x', OURS, {'from_account': EXT}, booked('bea')),
                ('from missing, our own transfer', HOLDER, '', EXT, {'from_account': OURS}, GONE),
                ('to missing, our own transfer', HOLDER, OURS, '', {'to_account': EXT}, GONE)):
            with self.subTest(label):
                got, reads = self.read(payer, sender, recipient, again)
                self.expect(got, want, label)
                self.assertEqual(reads, 1)

    def test_a_side_missing_twice_goes_to_the_reviewer(self):
        for payer in (NAMES['bea'], HOLDER, ''):
            for sender, recipient in (('', OURS), (OURS, ''), (EXT, ''), ('', EXT), ('', ''), (OURS, OURS)):
                with self.subTest(payer=payer, sides=(sender, recipient)):
                    got, reads = self.read(payer, sender, recipient, {})
                    self.assertEqual((got, reads), (UNREAD, 1))

    def test_the_gap_of_r234_our_transfer_with_only_one_number_read_is_never_booked(self):
        for numbers in ([OURS], [EXT, OURS]):
            before = self.read(HOLDER, '', '', numbers=numbers, flags=(RULES, SECOND, OUTGOING))
            self.assertEqual(before[0][0], 'booked', 'the earlier rules booked it')
            self.assertEqual(self.read(HOLDER, '', '', numbers=numbers), (UNREAD, 1))

    def test_a_second_reading_of_another_slip_or_with_another_account_is_not_used(self):
        for label, again in (('amount', {'amount': '501.00'}), ('date', {'date': '2020-01-02'}), ('reference', {'reference': 'SYNOTHERREF1'}),
                             ('amount unreadable', {'amount': ''}), ('not confirmed', {'transfer_successful': False}),
                             ('the side already read differs', {'to_account': OTHER})):
            with self.subTest(label):
                got, reads = self.read(NAMES['bea'], '', OURS, {'from_account': EXT, **again})
                self.assertEqual((got, reads), (UNREAD, 1))

    def test_the_same_facts_written_differently_are_the_same_slip(self):
        got, _ = self.read(NAMES['bea'], '', OURS, {'from_account': EXT, 'reference': 'syn-ref 0001', 'amount': '1,000.0'},
                           reference='SYNREF0001', amount='1000.00')
        self.expect(got, booked('bea'))

    def test_a_failed_second_reading_goes_to_the_reviewer(self):
        got, reads = self.read(NAMES['bea'], '', OURS, RuntimeError('provider down'))
        self.assertEqual((got, reads), (('pending', 'RECEIPT_PROCESSING_UNAVAILABLE'), 1))
        self.assertNotIn('accounts_read', self.saved())
        down = Mock(side_effect=RuntimeError('provider down'))
        for _ in range(2):
            self.run_job_now(dict(self.rows('m1')[0]), down)
        self.assertEqual((self.verdict('m1'), down.call_count, self.saved()['accounts_read']), (UNREAD, 2, {'state': 'unavailable'}))

    def test_a_second_reading_that_comes_back_after_an_outage_is_used(self):
        self.read(NAMES['bea'], '', OURS, RuntimeError('provider down'))
        back = Mock(return_value={**self.values['m1'], 'from_account': EXT})
        self.run_job_now(dict(self.rows('m1')[0]), back)
        self.expect(self.verdict('m1'), booked('bea'))
        self.assertEqual((back.call_count, self.extracted), (1, ['m1']))

    def test_a_reconsidered_slip_is_read_afresh(self):
        from mw_integration_agent.receipt_reconsider import requeue
        self.read(NAMES['bea'], '', OURS, {})
        requeue(self.j.db, self.rows('m1')[0], 'OPERATOR', None, url='https://scontent.fbcdn.net/m1')
        self.assertFalse({'extraction', 'accounts_read'} & set(self.saved()))

    def test_an_own_sender_without_the_certain_holder_name_is_read_again_then_asked(self):
        for payer in ('', 'ท***', NAMES['bea']):
            for recipient in (EXT, OTHER):
                with self.subTest(payer=payer, recipient=recipient):
                    self.assertEqual(self.read(payer, OURS, recipient, {}), (OWN, 1))
                    want = OWN if payer == NAMES['bea'] else GONE
                    self.assertEqual(self.read(payer, OURS, recipient, {'payer_name': HOLDER}), (want, 1))

    def test_a_slip_that_first_showed_a_borrower_is_never_ignored_on_the_second_reading(self):
        for payer in (NAMES['bea'], 'Zed Newpayer'):
            got = self.read(payer, '', OTHER, {'from_account': OURS, 'payer_name': HOLDER})
            self.assertEqual(got, (OWN, 1))

    def test_a_restart_never_repeats_the_second_reading(self):
        self.fresh(*FLAGS)
        self.direct('bea', 'm1')
        self.value('m1', NAMES['bea'], from_account='', to_account=OURS, account_numbers=[OURS])
        with self.assertRaises(Crash):
            self.work(Mock(side_effect=Crash))
        row = self.rows('m1')[0]
        self.assertEqual((row['status'], json.loads(row['result'])['accounts_read']), ('PENDING', {'state': 'started'}))
        again = Mock()
        self.run_job_now(dict(row), again)
        self.assertEqual((self.verdict('m1'), again.call_count, self.extracted), (UNREAD, 0, ['m1']))

    def test_not_a_receipt_and_an_unconfirmed_transfer_are_not_read_again(self):
        self.assertEqual(self.read('', '', '', is_payment_receipt=False), (GONE, 0))
        self.assertEqual(self.read('', '', '', transfer_successful=False), (held('TRANSFER_NOT_CONFIRMED'), 0))


class NameTests(TwoAccountsBase):
    """The payer-name second read and the account second read are one reading."""

    def test_one_second_reading_serves_both(self):
        got, reads = self.read('Zed Newpayer', '', OURS, {'from_account': EXT, 'payer_name': NAMES['dan']}, who='p', route='direct')
        self.expect(got, booked('dan'))
        self.assertEqual((reads, self.saved()['second_read']['state']), (1, 'used'))

    def test_its_name_never_replaces_a_borrower_name_silently(self):
        got, reads = self.read(NAMES['dan'], '', OURS, {'from_account': EXT, 'payer_name': NAMES['cal']}, who='p', route='direct')
        self.expect(got, booked('dan'))
        self.assertEqual(reads, 1)
        got, reads = self.read('Zed Newpayer', '', OURS, {'from_account': EXT, 'payer_name': 'Zed Another'}, who='p', route='direct')
        self.assertEqual((got, reads), (held('PAYER_UNRESOLVED'), 1))

    def test_with_both_accounts_the_name_is_still_read_again(self):
        got, reads = self.read('Zed Newpayer', EXT, OURS, {'payer_name': NAMES['dan']}, who='p', route='direct')
        self.expect(got, booked('dan'))
        self.assertEqual(reads, 1)


class SwitchTests(TwoAccountsBase):
    def test_off_and_older_readings_keep_the_earlier_rules(self):
        got, reads = self.read(NAMES['bea'], '', OURS, flags=(RULES, SECOND, OUTGOING))
        self.assertEqual((got, reads), (booked('bea'), 0))
        self.fresh(*FLAGS)
        self.direct('bea', 'm1')
        self.value('m1', NAMES['bea'], account_numbers=[OURS])   # saved before the switch: no from and to fields
        second = Mock()
        self.work(second)
        self.assertEqual((self.verdict('m1'), second.call_count), (booked('bea'), 0))

    def test_the_configuration_is_validated(self):
        config = load_json(ROOT / 'config.example.json')
        self.assertIs(config['receipt_two_accounts_enabled'], False)
        validate_config(config)
        for change, message in (({'receipt_two_accounts_enabled': 'yes'}, 'must be boolean'),
                                (ON, 'requires the claude extraction provider and receipt_outgoing_ignore_enabled')):
            with self.subTest(change), self.assertRaisesRegex(ConfigurationError, message):
                validate_config({**config, **change})


class ReviewerTests(TwoAccountsBase):
    def test_the_reason_is_plain_and_the_borrower_can_be_named(self):
        for sides, code, english in ((('', OURS), 'ACCOUNTS_UNREADABLE', 'even at higher resolution'), ((OURS, EXT), 'OWN_ACCOUNT_SENDER', 'our own transfer')):
            self.read(NAMES['bea'], *sides, {})
            row = self.rows('m1')[0]
            self.assertEqual(row['detail'], code)
            self.assertIn(code, DESIGNATION_REASONS)
            for language in ('English', 'ไทย'):
                text = held_text(row, None, language, self.m['accounts'], self.m['borrowers'])[1]
                self.assertNotIn(code, text)
                self.assertLessEqual(len(text), 1000)
            self.assertIn(english, held_text(row, None, 'English', self.m['accounts'], self.m['borrowers'])[1])

    def designate(self):
        row = self.rows('m1')[0]
        result = {**json.loads(row['result']), 'designated_borrower_id': 'bea', 'designated_by': 'p', 'designated_message': 'x'}
        with self.j.db:
            self.j.db.execute("UPDATE receipt_jobs SET status='PENDING',retry_after=0,attempts=0,result=? WHERE id=?", (json.dumps(result), row['id']))
        second = Mock()
        self.run_job_now(dict(self.rows('m1')[0]), second)
        self.assertEqual(second.call_count, 0)
        return self.verdict('m1')

    def test_naming_the_borrower_records_it_only_when_our_account_received_it(self):
        extra = {'receipt_hold_designation_enabled': True}
        for label, sender, recipient, want in (('from missing', '', OURS, 'booked'), ('a borrower number like ours', OURS, OTHER, 'booked'),
                                               ('our transfer out', OURS, EXT, 'review'), ('ours sent, to missing', OURS, '', 'review')):
            with self.subTest(label):
                self.read(NAMES['bea'], sender, recipient, {}, flags=(*FLAGS, extra))
                self.assertEqual(self.designate()[0], want)


class ReaderTests(unittest.TestCase):
    RESULT = {'is_payment_receipt': True, 'transfer_successful': True, 'date': '2026-12-22', 'time': '10:00', 'amount': '1.00', 'currency': 'THB',
              'reference': 'SYN123456', 'payer_name': 'Synthetic', 'account_numbers': ['1', '2']}
    BOTH = {**RESULT, 'from_account': '1', 'to_account': '2'}
    CONFIG = {'receipt_extraction_provider': 'claude', 'receipt_claude_model': 'claude-opus-5-5', 'receipt_gemini_model': 'gemini-3-flash'}

    @staticmethod
    def image(size=(900, 3000)):
        output = io.BytesIO()
        Image.new('RGB', size, 'white').save(output, format='PNG')
        return output.getvalue()

    def test_the_web_app_reading_is_unchanged(self):
        sent = claude.body(b'x', 'm', 'low')
        self.assertEqual(sent['messages'][0]['content'][1]['text'], receipt_image.PROMPT)
        self.assertEqual(sent['output_config']['format']['schema'], receipt_image.SCHEMA)
        self.assertNotIn('from_account', json.dumps([receipt_image.SCHEMA, receipt_image.PROMPT]))
        with patch.object(claude, 'extract', return_value=dict(self.RESULT)) as call:
            value = receipt_image.recognize({**self.CONFIG, **ON}, self.image(), 'claude')
        self.assertEqual(value['result'], self.RESULT)
        self.assertNotIn('sides', call.call_args.kwargs)

    def test_the_cycle_asks_for_both_sides_with_either_provider(self):
        for body in (claude.body(b'x', 'm', 'low', sides=True), gemini.body(b'x', 'gemini-3-flash', sides=True)):
            text = json.dumps(body, ensure_ascii=False)
            self.assertIn('from_account', text)
            self.assertIn('RECIPIENT\'s, printed in the to', text)
        with patch.object(claude, 'extract', return_value=dict(self.BOTH)) as call:
            value = receipt_image.recognize(self.CONFIG, self.image(), 'claude', sides=True)
        self.assertEqual((value['result'], call.call_args.kwargs['sides']), (self.BOTH, True))
        with patch.object(claude, 'extract', side_effect=RuntimeError), patch.object(gemini, 'extract', return_value=dict(self.BOTH)) as call, \
                patch.object(gemini, 'model', return_value='gemini-3-flash'):
            value = receipt_image.recognize(self.CONFIG, self.image(), 'claude', fallback='gemini', sides=True)
        self.assertEqual((value['provider'], value['result'], call.call_args.kwargs['sides']), ('gemini', self.BOTH, True))

    def test_the_shape_is_exact_for_each_reading(self):
        self.assertEqual(receipt_image.checked(dict(self.BOTH), sides=True), self.BOTH)
        for value, sides in ((self.BOTH, False), (self.RESULT, True), ({**self.BOTH, 'to_account': None}, True)):
            with self.assertRaises(receipt_image.RecognitionUnavailable):
                receipt_image.checked(dict(value), sides=sides)

    def test_the_second_reading_uses_a_larger_image_and_asks_for_the_accounts(self):
        read = receipt_image.second_read.__wrapped__
        for flags, sides in (({}, False), (ON, True)):
            with patch.object(claude, 'extract', return_value=dict(self.BOTH if sides else self.RESULT)) as call:
                read({**self.CONFIG, **flags}, self.image())
            kwargs = call.call_args.kwargs
            with Image.open(io.BytesIO(kwargs['prepared_image'][0])) as sent:
                self.assertEqual(max(sent.size), receipt_image.SECOND_SIDE)
            self.assertGreater(receipt_image.SECOND_SIDE, claude.MAX_SIDE)
            self.assertEqual((kwargs.get('sides', False), 'two different numbers' in kwargs['note']), (sides, sides))

    def test_a_small_picture_is_enlarged_for_the_second_reading_only(self):
        for size, enlarge, want in (((1080, 1400), True, (1851, 2400)), ((1080, 1400), False, (1080, 1400)), ((200, 300), True, (600, 900)),
                                    ((900, 3000), True, (720, 2400))):
            with self.subTest(size=size, enlarge=enlarge), \
                    Image.open(io.BytesIO(claude.prepared(self.image(size), receipt_image.SECOND_SIDE, enlarge=enlarge)[0])) as sent:
                self.assertEqual(sent.size, want)

    def test_two_accounts(self):
        for sender, recipient, short, want in (
                (EXT, OURS, False, (EXT, OURS)), ('', OURS, False, ('', OURS)), (None, 5, False, ('', '')), ('5555555555', EXT, False, ('', '')),
                ('x-9702', OURS, False, ('', OURS)), ('x-9702', OURS, True, ('x-9702', OURS)), ('9702', OURS, True, ('', OURS)),
                ('๑๒๓-๔-๕๖๗๘๙-๐', EXT, False, ('๑๒๓-๔-๕๖๗๘๙-๐', EXT)), ('not a number', EXT, False, ('', EXT))):
            with self.subTest(sender=sender, short=short):
                self.assertEqual(two_accounts({'from_account': sender, 'to_account': recipient}, short=short), want)


if __name__ == '__main__':
    unittest.main()
