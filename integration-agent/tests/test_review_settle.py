"""R181: close choices (code 4) in the pay-forward options request (owner, 21 November 2026: "loan closure option should
be given"). With `loan_settle_options_enabled` (default off) a slip above what is due offers to close one or several of the
borrower's loans from the server plan's settle entries: one payment, agent command schemaVersion 11, reviewed mode only.
The server plan and the Loan Close quotes are mocked here; the SQL runs in scripts/database/Test-AgentReceiptSettle.sql."""
import json
import unittest
from datetime import datetime, timedelta
from unittest.mock import patch

from mw_integration_agent import receipt_api, review_app
from mw_integration_agent.config import ConfigurationError, load_json, validate_config
from mw_integration_agent.partner_review import options_choice, request_text
from mw_integration_agent.receipt_rules import BANGKOK, ReceiptInvalid
from mw_integration_agent.review_proposal import MAX_CLOSE_CHOICES, chosen_plan, chosen_purpose, plan
from mw_integration_agent.review_cycle import automatic_payment
from test_config import ROOT
import test_review_cycle_options as cycle_fixture
from test_receipt_api_v9 import ASSET, CONFIG as API_CONFIG

DAY = datetime.now(BANGKOK).date().isoformat()
HA, HB, HC = 'a' * 64, 'b' * 64, 'c' * 64
OPTIONS = {'pay_forward_options_enabled': True, 'partner_review_execution_enabled': True, 'database_enabled': True}
SETTLE = dict(OPTIONS, loan_settle_options_enabled=True, receipt_payment_api_enabled=True)
B = {'id': 'k', 'username': 'kathy', 'enabled': True, 'name_en': 'Kathy', 'name_th': 'เคที'}


def loan(key, principal, daily, start, label):
    return {'id': key, 'status': 'ยังไม่ปิดยอด', 'type': 'ดอกเบี้ยรายวัน', 'auto': True, 'principal': principal, 'daily': daily, 'date': start,
            'loan_key': label}


def kathy():
    """Kathy's case: ฿1,000 (15 Nov, ฿100/day) and ฿2,000 (9 Nov, ฿200/day), interest ฿300 due today; the slip ฿3,300."""
    return {'loans': [loan('KA', '1000', '100', '2026-11-15', 'เคที - Kathy-฿1,000-15/11-10%'), loan('KB', '2000', '200', '2026-11-09', 'เคที - Kathy-฿2,000-09/11-10%')],
            'charges': [{'id': 'KA-today', 'loan': 'KA', 'date': DAY, 'principal': '0', 'interest': '100'},
                        {'id': 'KB-today', 'loan': 'KB', 'date': DAY, 'principal': '0', 'interest': '200'}]}


def receipt(amount, day=DAY):
    return {'amount': str(amount), 'date': day, 'time': '16:29', 'reference': 'TESTREF', 'account_id': 'a', 'account_label': 'Dad SCB'}


class Server:
    """The server's pay-forward plan and Loan Close quotes for synthetic loans {id: (payoffRemainder, planHash)}."""

    def __init__(self, remainder, loans, due='300', uncovered=None, quotes=None):
        self.remainder, self.loans, self.due = remainder, loans, due
        self.uncovered = uncovered or {}   # {frozenset(ids): uncovered} for a settle purpose
        self.quotes = quotes if quotes is not None else {i: {'planHash': h, 'rebate': None} for i, (_, h) in loans.items() if h}
        self.reads = []

    def rows(self, n):
        return [{'loanId': 'KB', 'chargeDate': (datetime.fromisoformat(DAY) + timedelta(days=i + 1)).date().isoformat()} for i in range(n)]

    def read(self, config, sql, variables=None):
        purpose = json.loads(variables['purpose']);self.reads.append(purpose)
        if not purpose['principal']:
            return {'dueTotal': self.due, 'remainder': str(self.remainder), 'uncovered': '0', 'settles': [], 'blocked': [], 'paidThrough': {'KB': DAY},
                    'forward': self.rows(3), 'allocations': [], 'due': [], 'principal': [],
                    'options': [{'loanId': i, 'kind': None, 'payoffRemainder': p, 'settlesWith': {'payoff': str(int(p) + 100), 'planHash': h} if h else None}
                                for i, (p, h) in self.loans.items()]}
        ids = [e['loanId'] for e in purpose['principal']]
        return {'uncovered': self.uncovered.get(frozenset(ids), '0'), 'settles': ids, 'blocked': [],
                'forward': self.rows(2) if purpose['forward'] else [], 'allocations': [{'chargeId': 'x'}], 'materialize': [],
                'principal': [{'loanId': e['loanId'], 'kind': 'settle', 'chargeId': e['loanId'] + '-today', 'chargeDate': DAY, 'amount': e['amount'],
                               'accruedInterest': '0', 'principalDue': e['amount'], 'planHash': self.loans[e['loanId']][1]} for e in purpose['principal']]}

    def quote(self, config, loan_id):
        if loan_id not in self.quotes:raise receipt_api.QuoteRefused('LOAN_CLOSE_QUOTE_UNAVAILABLE')
        return self.quotes[loan_id]


class TenLoans(Server):
    """Server, with the `partial` loans quoted for close (payoff above the remainder) but taking principal: kind 'raise' in the
    forward plan, and a principal purpose that neither settles nor leaves money uncovered."""

    def __init__(self, remainder, loans, partial, **kw):
        super().__init__(remainder, loans, **kw);self.partial = partial

    def read(self, config, sql, variables=None):
        value = super().read(config, sql, variables)
        purpose = json.loads(variables['purpose'])
        if not purpose['principal']:
            for option in value['options']:
                if option['loanId'] in self.partial:option.update(kind='raise', accruedInterest='0')
        elif not purpose['forward'] and [e['loanId'] for e in purpose['principal']][0] in self.partial and len(purpose['principal']) == 1:
            e = purpose['principal'][0]
            value.update(settles=[], principal=[{'loanId': e['loanId'], 'kind': 'raise', 'amount': e['amount'], 'dailyAfter': '9', 'outstandingAfter': '47000'}])
        return value


def kathy_server(**kw):
    return Server(3000, {'KA': ('1000', HA), 'KB': ('2000', HB)}, **kw)


def propose(server, config=SETTLE, amount=3300, facts=None, day=DAY):
    with patch('mw_integration_agent.review_proposal.read_query', side_effect=server.read), \
            patch('mw_integration_agent.receipt_api.close_quote', side_effect=server.quote):
        return plan(receipt(amount, day), B, facts or kathy(), DAY, config=config)


class CloseChoicesTests(unittest.TestCase):
    def test_1_switch_off_is_todays_request_byte_for_byte(self):
        off = propose(kathy_server(), OPTIONS)
        self.assertNotIn('close', off['options'])
        self.assertEqual(off, propose(kathy_server(), dict(OPTIONS, loan_settle_options_enabled=False)))
        self.assertEqual([b['reason'] for b in off['options']['blocked']], ['settles', 'settles'])
        self.assertIsNone(chosen_purpose(off['options'], options_choice('4')), '4 asks again without close choices')
        self.assertIn('Remainder settles', request_text(off, 'English')[1])

    def test_2_kathy_both_loans_and_the_singles_with_the_rest_forward(self):
        proposal = propose(kathy_server())
        close = proposal['options']['close']
        self.assertEqual([[l['loanId'] for l in c['loans']] for c in close], [['KA'], ['KB'], ['KA', 'KB']])
        both = close[2]
        self.assertEqual((both['forward'], both['rest'], [l['planHash'] for l in both['loans']]), (False, '0', [HA, HB]))
        self.assertEqual([(c['forward'], c['rest']) for c in close[:2]], [(True, '2000'), (True, '1000')])
        self.assertEqual(chosen_purpose(proposal['options'], options_choice('4 3')),
                         {'forward': False, 'principal': [{'loanId': 'KA', 'amount': '1000'}, {'loanId': 'KB', 'amount': '2000'}], 'loans': None})
        # planSha256 covers every plan read: a changed quote hash of one loan changes it.
        changed = propose(Server(3000, {'KA': ('1000', HA), 'KB': ('2000', HC)}))
        self.assertNotEqual(changed['options']['planSha256'], proposal['options']['planSha256'])

    def test_3_close_and_rest_forward_only_when_the_plan_covers_everything(self):
        proposal = propose(kathy_server(uncovered={frozenset(['KA']): '500'}))
        self.assertEqual([[l['loanId'] for l in c['loans']] for c in proposal['options']['close']], [['KB'], ['KA', 'KB']])

    def test_4_two_exact_sets_are_both_offered_and_the_cap_is_six(self):
        server = Server(3000, {'L1': ('1000', HA), 'L2': ('2000', HB), 'L3': ('3000', HC)})
        facts = {'loans': [loan(i, p, '10', '2026-11-01', i) for i, p in (('L1', '1000'), ('L2', '2000'), ('L3', '3000'))], 'charges': []}
        proposal = propose(server, amount=3300, facts=dict(facts, charges=[{'id': 'c', 'loan': 'L1', 'date': DAY, 'principal': '0', 'interest': '300'}]))
        close = proposal['options']['close']
        # R227 B2: the cap is six; the exact sets L3 and L1 + L2 and the singles below the remainder, L1 and L2 (the largest
        # affordable set is L1 + L2, the exact set again, so it is not offered twice).
        self.assertEqual(MAX_CLOSE_CHOICES, 6)
        self.assertEqual([[l['loanId'] for l in c['loans']] for c in close], [['L1'], ['L2'], ['L3'], ['L1', 'L2']])
        self.assertEqual(options_choice('4 2'), {'kind': 'close', 'loan': 2})

    def test_5_not_offered(self):
        # No quote basis (defaulted, several charges today, not daily-interest: no settlesWith) or an unreadable quote.
        proposal = propose(Server(3000, {'KA': ('1000', None), 'KB': ('2000', HB)}))
        self.assertEqual([[l['loanId'] for l in c['loans']] for c in proposal['options']['close']], [['KB']])
        proposal = propose(kathy_server(quotes={'KB': {'planHash': HB, 'rebate': None}}))
        self.assertEqual([[l['loanId'] for l in c['loans']] for c in proposal['options']['close']], [['KB']])
        # A quote that no longer matches the plan's hash drops the choice.
        proposal = propose(kathy_server(quotes={'KA': {'planHash': HC, 'rebate': None}, 'KB': {'planHash': HB, 'rebate': None}}))
        self.assertEqual([[l['loanId'] for l in c['loans']] for c in proposal['options']['close']], [['KB']])
        # A slip dated yesterday gets no options request at all (as today).
        yesterday = (datetime.fromisoformat(DAY) - timedelta(days=1)).date().isoformat()
        self.assertEqual(propose(kathy_server(), day=yesterday)['action'], 'Overpayment review')

    def test_6_plan_is_unchanged(self):
        # The slip equal to one loan's payoff (฿1,000 + its ฿100 today) is the R128 Loan Close; inside the latest day a Lump Sum.
        self.assertEqual(propose(kathy_server(), amount=1100)['action'], 'Loan Close')
        self.assertEqual(propose(kathy_server(), amount=300)['action'], 'Lump Sum')

    def test_7_reply_parsing(self):
        self.assertEqual(options_choice('4'), {'kind': 'close', 'loan': None})
        self.assertEqual(options_choice(' 4  2 '), {'kind': 'close', 'loan': 2})
        proposal = propose(kathy_server())
        self.assertIsNone(chosen_purpose(proposal['options'], options_choice('4')), 'several choices: 4 alone asks again')
        self.assertIsNone(chosen_purpose(proposal['options'], options_choice('4 9')))
        one = propose(Server(1000, {'KA': ('1000', HA)}), amount=1300)
        self.assertEqual(chosen_purpose(one['options'], options_choice('4')), {'forward': False, 'principal': [{'loanId': 'KA', 'amount': '1000'}], 'loans': None})

    def test_request_text(self):
        proposal = propose(kathy_server(quotes={'KA': {'planHash': HA, 'rebate': {'amount': '50', 'hasOpenLoan': True, 'offset': {'covered': '50'}, 'referrer': {'displayName': 'Lisa'}}},
                                                'KB': {'planHash': HB, 'rebate': None}}))
        english = request_text(proposal, 'English')[1].split('\n')
        self.assertIn('4 3 = close both loans: ฿1,000 (15 Nov, 10%) + ฿2,000 (9 Nov, 10%)', english)
        self.assertTrue(any(line.startswith('4 1 = close loan ฿1,000 (15 Nov, 10%); rest ฿2,000: pay forward ') for line in english), english)
        # R218: the referrer's open loan no longer preselects an offset; every close books the rebate pending.
        self.assertIn('If 4 1: referral rebate ฿50 pending to Lisa', english)
        self.assertIn('If 4 3: referral rebate ฿50 pending to Lisa', english)
        self.assertFalse(any('offset to' in line for line in english), english)
        self.assertFalse(any(line.startswith('Remainder settles') for line in english), 'the offered loans leave the record-in-the-app line')
        self.assertLess(english.index('4 3 = close both loans: ฿1,000 (15 Nov, 10%) + ฿2,000 (9 Nov, 10%)'), english.index('3 = recheck (edit the charges in the app first, then reply 3)'))
        thai = request_text(proposal, 'ไทย')[1]
        self.assertIn('4 3 = ปิดทั้ง 2 สัญญา: ฿1,000 (15 พ.ย., 10%) + ฿2,000 (9 พ.ย., 10%)', thai)
        # UX-R181-06: too long, the rebate notes go first, then the single-loan lines, keeping the line closing both.
        from mw_integration_agent import partner_notice
        with patch.object(partner_notice, 'BODY_LIMIT', len(request_text(proposal, 'English')[1]) - 1):
            squeezed = request_text(proposal, 'English')[1]
        self.assertNotIn('If 4 1:', squeezed)

    def test_8_chosen_plan_requires_the_approved_settles_and_hashes(self):
        proposal = propose(kathy_server())
        purpose = chosen_purpose(proposal['options'], options_choice('4 3'))
        with patch('mw_integration_agent.review_proposal.read_query', side_effect=kathy_server().read):
            self.assertEqual([e['kind'] for e in chosen_plan(SETTLE, proposal, purpose)['principal']], ['settle', 'settle'])
        for server in (Server(3000, {'KA': ('1000', HA), 'KB': ('2000', HC)}), kathy_server(uncovered={frozenset(['KA', 'KB']): '1'})):
            with patch('mw_integration_agent.review_proposal.read_query', side_effect=server.read), self.assertRaisesRegex(Exception, 'PAY_FORWARD_PLAN_CHANGED'):
                chosen_plan(SETTLE, proposal, purpose)

    def test_8_payload_is_v11_with_the_settle_plan_hashes(self):
        proposal = propose(kathy_server())
        purpose = chosen_purpose(proposal['options'], options_choice('4 3'))
        with patch('mw_integration_agent.review_proposal.read_query', side_effect=kathy_server().read):
            read = dict(chosen_plan(SETTLE, proposal, purpose), purpose=purpose)
        read['allocations'] = [{'chargeId': 'KA-today', 'principal': '1000', 'interest': '100', 'expectedPrincipalRemaining': '1000', 'expectedInterestRemaining': '100', 'chargeDate': DAY}]
        review = {'id': 'r1', 'deciding_partner': 'p'}
        command = receipt_api.payload(API_CONFIG, review, proposal, ASSET, False, plan=read)['command']
        self.assertEqual(command['schemaVersion'], 11)
        self.assertEqual([(e['kind'], e['planHash']) for e in command['principal']], [('settle', HA), ('settle', HB)])
        # Any other choice stays v10 without planHash.
        read['principal'] = [{'loanId': 'KA', 'kind': 'raise', 'chargeId': 'KA-today', 'chargeDate': DAY, 'amount': '10', 'accruedInterest': '0', 'principalDue': '10', 'planHash': None}]
        command = receipt_api.payload(API_CONFIG, review, proposal, ASSET, False, plan=read)['command']
        self.assertEqual((command['schemaVersion'], 'planHash' in command['principal'][0]), (10, False))

    def test_9_automatic_mode_never_carries_a_close(self):
        proposal = propose(kathy_server())
        config = dict(SETTLE, receipt_auto_payment_enabled=True, receipt_auto_payment_cutoff='2026-01-01T00:00:00+00:00')
        self.assertFalse(automatic_payment(config, {'created_at': 9e9, 'result': '{}'}, proposal))
        with self.assertRaisesRegex(ConfigurationError, 'PAY_FORWARD_PLAN_REQUIRED'):
            receipt_api.payload(API_CONFIG, {'id': 'r1', 'deciding_partner': 'p'}, proposal, ASSET, True, plan={'purpose': {}})


# R227 B2 (owner, 20 December 2026; Forge's PROD read): Bell2's six open loans (12, 14 and 16 Oct, 16, 19 and 22 Nov; ids
# in that order), ฿500 due today and the slip ฿12,500, Closing amount today: the payoff remainders after the due add up to
# the remainder ฿12,000 exactly. Before, only the first five loans were read (no exact set) and three choices fitted.
BELL2 = (('N1', '1000', HA, '2026-10-12'), ('N2', '1000', HB, '2026-10-14'), ('N3', '1000', HC, '2026-10-16'),
         ('N4', '7000', 'd' * 64, '2026-11-16'), ('N5', '1000', 'e' * 64, '2026-11-19'), ('N6', '1000', 'f' * 64, '2026-11-22'))


def toon(due='0'):
    """R238, Toon's case: two loans of ฿1,000 (2 and 23 Dec, ฿100/day), today's interest paid; the slip ฿1,000 closes either."""
    return {'loans': [loan('T1', '1000', '100', '2026-12-02', 'ตูน - Toon-฿1,000-02/12-10%'), loan('T2', '1000', '100', '2026-12-23', 'ตูน - Toon-฿1,000-23/12-10%')],
            'charges': [{'id': i + '-today', 'loan': i, 'date': DAY, 'principal': '0', 'interest': due} for i in ('T1', 'T2')]}


def toon_server(**kw):
    return Server(1000, {'T1': ('1000', HA), 'T2': ('1000', HB)}, due='0', **kw)


class TiedPayoffTests(unittest.TestCase):
    """R238 (owner, 23 December 2026): a slip equal to the payoff of several loans asks which loan to close."""

    def held(self, *args, **kw):
        with self.assertRaisesRegex(ReceiptInvalid, '^LOAN_CLOSE_AMBIGUOUS$'):propose(*args, **{'amount': 1000, 'facts': toon(), **kw})

    def test_each_tied_loan_is_a_choice_of_its_own(self):
        proposal = propose(toon_server(), amount=1000, facts=toon())
        self.assertEqual((proposal['action'], proposal['loan_id']), ('Pay forward options', None))
        self.assertNotIn('approved_allocation_method', proposal)
        self.assertEqual([([l['loanId'] for l in c['loans']], c['forward'], c['rest']) for c in proposal['options']['close']],
                         [(['T1'], False, '0'), (['T2'], False, '0')])
        self.assertIsNone(chosen_purpose(proposal['options'], options_choice('4')), '4 alone does not pick a loan')
        self.assertEqual(chosen_purpose(proposal['options'], options_choice('4 2')),
                         {'forward': False, 'principal': [{'loanId': 'T2', 'amount': '1000'}], 'loans': None})
        self.assertFalse(automatic_payment({'receipt_auto_payment_enabled': True}, {}, proposal), 'never automatic')

    def test_the_request_names_both_loans(self):
        proposal = propose(toon_server(), amount=1000, facts=toon())
        english, thai = request_text(proposal, 'English')[1], request_text(proposal, 'ไทย')[1]
        self.assertIn('\n4 1 = close loan ฿1,000 (2 Dec, 10%)\n4 2 = close loan ฿1,000 (23 Dec, 10%)\n', english)
        self.assertIn('\n4 1 = ปิดสัญญา ฿1,000 (2 ธ.ค., 10%)\n4 2 = ปิดสัญญา ฿1,000 (23 ธ.ค., 10%)\n', thai)
        self.assertNotIn('record in the app', english)

    def test_the_review_page_gets_the_same_choices(self):
        proposal = propose(toon_server(), amount=1000, facts=toon())
        self.assertEqual(review_app.review_kind(proposal), 'options')
        choices = review_app.request_words(proposal, False, False, None)[2]
        self.assertEqual([c for c, _ in choices], ['1', '4 1', '4 2', '3', 'reject'])

    def test_held_as_before_without_the_close_switch_or_config(self):
        self.held(toon_server(), OPTIONS)
        self.held(toon_server(), dict(SETTLE, pay_forward_options_enabled=False))
        self.held(toon_server(), None)

    def test_held_when_a_tied_loan_cannot_be_offered(self):
        # Offering only the other loan would hide the tie: no quote basis, an unreadable or changed quote, an uncovered plan.
        self.held(Server(1000, {'T1': ('1000', None), 'T2': ('1000', HB)}, due='0'))
        self.held(toon_server(quotes={'T2': {'planHash': HB, 'rebate': None}}))
        self.held(toon_server(quotes={'T1': {'planHash': HC, 'rebate': None}, 'T2': {'planHash': HB, 'rebate': None}}))
        self.held(toon_server(uncovered={frozenset(['T1']): '1'}))

    def test_held_when_interest_due_on_both_leaves_less_than_a_payoff(self):
        # ฿1,100 = either payoff (฿1,000 + its ฿100), but the ฿200 due on both is paid first: ฿900 closes neither.
        self.held(Server(900, {'T1': ('1000', HA), 'T2': ('1000', HB)}, due='200'), amount=1100, facts=toon('100'))
        # Nothing left after the unpaid charges: no options at all.
        self.held(Server(0, {'T1': ('1000', HA), 'T2': ('1000', HB)}, due='1100'), amount=1100, facts=toon('100'))

    def test_a_slip_of_another_day_is_no_tie(self):
        yesterday = (datetime.fromisoformat(DAY) - timedelta(days=1)).date().isoformat()
        self.assertEqual(propose(toon_server(), amount=1000, facts=toon(), day=yesterday)['action'], 'Overpayment review')

    def test_one_match_is_still_the_loan_close(self):
        facts = toon();facts['loans'][1]['principal'] = '900'
        self.assertEqual((lambda p: (p['action'], p['loan_id']))(propose(toon_server(), amount=1000, facts=facts)), ('Loan Close', 'T1'))

    def test_chosen_plan_settles_only_the_chosen_loan(self):
        server = toon_server();proposal = propose(server, amount=1000, facts=toon())
        purpose = chosen_purpose(proposal['options'], options_choice('4 1'))
        with patch('mw_integration_agent.review_proposal.read_query', side_effect=server.read):
            self.assertEqual(chosen_plan(SETTLE, proposal, purpose)['settles'], ['T1'])
        with patch('mw_integration_agent.review_proposal.read_query', side_effect=Server(1000, {'T1': ('1000', HC), 'T2': ('1000', HB)}).read), \
                self.assertRaisesRegex(ReceiptInvalid, 'PAY_FORWARD_PLAN_CHANGED'):chosen_plan(SETTLE, proposal, purpose)


def bell2_facts():
    return {'loans': [loan(i, '5000' if i == 'N4' else '1000', '10', d, f"เบล - Bell2-฿{5000 if i == 'N4' else 1000:,}-{d[8:]}/{d[5:7]}-10%") for i, _, _, d in BELL2],
            'charges': [{'id': 'N1-today', 'loan': 'N1', 'date': DAY, 'principal': '0', 'interest': '500'}]}


def bell2_server(remainder=12000, payoffs=None, **kw):
    return Server(remainder, {i: ((payoffs or {}).get(i, p), h) for i, p, h, _ in BELL2}, due='500', **kw)


def bell2(server=None, config=SETTLE, remainder=12000, facts=None):
    return propose(server or bell2_server(remainder), config=config, amount=remainder + 500, facts=facts or bell2_facts())


def sets(proposal):
    return [[l['loanId'] for l in c['loans']] for c in proposal['options'].get('close') or []]


ALL6 = [i for i, _, _, _ in BELL2]
SINGLES5 = [[i] for i in ALL6[:5]]


class CloseAllTests(unittest.TestCase):
    """R227 B2 (Archie, revised): close all, outside the five-loan cut and the subset search, in a place the cap never trims."""

    def test_bell2_close_all_six_and_the_first_five_singles(self):
        proposal = bell2()
        self.assertEqual(sets(proposal), SINGLES5 + [ALL6])
        last = proposal['options']['close'][-1]
        self.assertEqual((last['forward'], last['rest'], last['restSpan']), (False, '0', None))
        self.assertEqual(set(last), {'loans', 'forward', 'rest', 'restSpan', 'rebates'}, 'no new keys in the choice shape')
        english = request_text(proposal, 'English')[1].split('\n')
        self.assertEqual([line.split(' = ')[0] for line in english if line.startswith('4 ')], ['4 1', '4 2', '4 3', '4 4', '4 5', '4 6'])
        self.assertEqual(english[english.index('3 = recheck (edit the charges in the app first, then reply 3)') - 1],
                         '4 6 = close all 6 loans: ฿1,000 (12 Oct, 10%) + ฿1,000 (14 Oct, 10%) + ฿1,000 (16 Oct, 10%) + ฿5,000 (16 Nov, 10%) + ฿1,000 (19 Nov, 10%) + ฿1,000 (22 Nov, 10%)')
        self.assertFalse(any(line.startswith('Remainder settles') for line in english), english)
        self.assertIn('4 6 = ปิดทั้ง 6 สัญญา: ', request_text(proposal, 'ไทย')[1])
        self.assertEqual(chosen_purpose(proposal['options'], options_choice('4 6')),
                         {'forward': False, 'principal': [{'loanId': i, 'amount': p} for i, p, _, _ in BELL2], 'loans': None})
        self.assertIsNone(chosen_purpose(proposal['options'], options_choice('4 7')))

    def test_not_offered(self):
        # One loan without a quote basis (no settlesWith): not every loan can close, so no close all.
        server = bell2_server();server.loans['N6'] = ('1000', None)
        self.assertNotIn(ALL6, sets(bell2(server)))
        # A quote that cannot be read now: the plan read passes but the choice is left out.
        quotes = {i: {'planHash': h, 'rebate': None} for i, _, h, _ in BELL2 if i != 'N3'}
        self.assertNotIn(ALL6, sets(bell2(bell2_server(quotes=quotes))))
        # The payoffs off by ฿1 (one loan ฿1 more, or the remainder ฿1 more): no close all, and no rest offered in its place.
        self.assertNotIn(ALL6, sets(bell2(bell2_server(payoffs={'N4': '7001'}))))
        self.assertNotIn(ALL6, sets(bell2(remainder=12001)))
        # The plan cannot cover the close (uncovered): not offered.
        self.assertNotIn(ALL6, sets(bell2(bell2_server(uncovered={frozenset(ALL6): '1'}))))

    def test_the_cap_five_singles_and_close_all_never_trimmed(self):
        self.assertEqual(MAX_CLOSE_CHOICES, 6)
        close = bell2()['options']['close']
        self.assertEqual((len(close), [len(c['loans']) for c in close]), (6, [1, 1, 1, 1, 1, 6]))
        # Nine loans: above MAX_EXACT_SEARCH the subset search is off, and close all still comes, with five singles.
        nine = BELL2 + tuple((f'N{n}', '500', str(n) * 64, f'2026-11-{n + 18}') for n in (7, 8, 9))
        facts = bell2_facts();facts['loans'] += [loan(i, p, '10', d, i) for i, p, _, d in nine[6:]]
        server = Server(13500, {i: (p, h) for i, p, h, _ in nine}, due='500')
        proposal = propose(server, amount=14000, facts=facts)
        self.assertEqual(sets(proposal), SINGLES5 + [[i for i, _, _, _ in nine]])
        # An open loan the plan has no option for: not every loan, so no close all (and no subset search here); its place
        # goes to a sixth single.
        facts['loans'].append(loan('N10', '1000', '10', '2026-11-30', 'N10'))
        self.assertEqual(sets(propose(server, amount=14000, facts=facts)), SINGLES5 + [['N6']])

    def test_exact_sets_still_come_before_the_singles(self):
        # ฿8,000: N4 + one of the five ฿1,000 loans is exact (five sets); with the cap, they fill five places, then one single.
        proposal = bell2(remainder=8000)
        self.assertEqual(len(sets(proposal)), 6)
        self.assertEqual(sum(1 for s in sets(proposal) if len(s) == 2), 5)
        self.assertNotIn(ALL6, sets(proposal))

    def test_chosen_plan_refuses_a_changed_hash_for_one_of_the_six(self):
        proposal = bell2()
        purpose = chosen_purpose(proposal['options'], options_choice('4 6'))
        with patch('mw_integration_agent.review_proposal.read_query', side_effect=bell2_server().read):
            self.assertEqual([e['kind'] for e in chosen_plan(SETTLE, proposal, purpose)['principal']], ['settle'] * 6)
        changed = bell2_server();changed.loans['N5'] = ('1000', HC)
        with patch('mw_integration_agent.review_proposal.read_query', side_effect=changed.read), self.assertRaisesRegex(Exception, 'PAY_FORWARD_PLAN_CHANGED'):
            chosen_plan(SETTLE, proposal, purpose)

    def test_payload_v11_carries_all_six_settles(self):
        proposal = bell2()
        purpose = chosen_purpose(proposal['options'], options_choice('4 6'))
        with patch('mw_integration_agent.review_proposal.read_query', side_effect=bell2_server().read):
            read = dict(chosen_plan(SETTLE, proposal, purpose), purpose=purpose)
        read['allocations'] = [{'chargeId': 'N1-today', 'principal': '0', 'interest': '500', 'expectedPrincipalRemaining': '0', 'expectedInterestRemaining': '500', 'chargeDate': DAY}]
        command = receipt_api.payload(API_CONFIG, {'id': 'r1', 'deciding_partner': 'p'}, proposal, ASSET, False, plan=read)['command']
        self.assertEqual(command['schemaVersion'], 11)
        self.assertEqual([(e['loanId'], e['kind'], e['planHash']) for e in command['principal']], [(i, 'settle', h) for i, _, h, _ in BELL2])

    def test_squeeze_keeps_close_all(self):
        rebate = {'amount': '150', 'hasOpenLoan': False, 'referrer': {'displayName': 'สมศักดิ์ วงศ์สวัสดิ์ ผู้แนะนำ'}}
        proposal = bell2(bell2_server(quotes={i: {'planHash': h, 'rebate': rebate} for i, _, h, _ in BELL2}))
        from mw_integration_agent import partner_notice
        for language, line in (('English', '4 6 = close all 6 loans: '), ('ไทย', '4 6 = ปิดทั้ง 6 สัญญา: ')):
            with self.subTest(language):
                full = request_text(proposal, language)[1]
                self.assertIn(line, full)
                with patch.object(partner_notice, 'BODY_LIMIT', len(full) - 1):
                    squeezed = request_text(proposal, language)[1]
                self.assertIn(line, squeezed);self.assertLess(len(squeezed), len(full))
        # The longest Thai case fits the Instagram limit.
        self.assertLessEqual(len(request_text(proposal, 'ไทย')[1]), partner_notice.BODY_LIMIT)

    def test_ten_loans_stay_within_the_twelve_review_codes(self):
        # Five large loans (P1 to P5, the first five by id: a "2 n" principal option each) and five ฿1,000 loans (S1 to S5),
        # remainder ฿3,000: 1, 2 1 to 2 5, 3 and reject leave four close choices; without the guard there would be six
        # (ten exact sets of three and five singles), fourteen codes, and the Review page would drop the item.
        big = {f'P{n}': ('50000', str(n) * 64) for n in range(1, 6)}
        small = {f'S{n}': ('1000', chr(96 + n) * 64) for n in range(1, 6)}
        server = TenLoans(3000, {**big, **small}, due='500', partial=set(big))
        facts = {'loans': [loan(i, '50000' if i in big else '1000', '10', '2026-11-01', i) for i in [*big, *small]],
                 'charges': [{'id': 'P1-today', 'loan': 'P1', 'date': DAY, 'principal': '0', 'interest': '500'}]}
        proposal = propose(server, amount=3500, facts=facts)
        options = proposal['options']
        self.assertEqual(len(options['principal']), 5)
        self.assertEqual(len(options['close']), 4)
        from mw_integration_agent.partner_review import offered_numbers
        from mw_integration_agent.review_app import request_words
        for thai in (False, True):
            codes = [code for code, _ in request_words(proposal, thai, None, None)[2]]
            self.assertEqual(len(codes), 12, codes);self.assertEqual(set(codes), set(offered_numbers(options)) | {'reject'})
        # The exact sets come first: the four kept are sets of three.
        self.assertTrue(all(len(c['loans']) == 3 for c in options['close']))
        # Without the guard (a limit nothing reaches) the same plan would offer six.
        with patch('mw_integration_agent.review_proposal.REVIEW_CODE_LIMIT', 99):
            self.assertEqual(len(propose(server, amount=3500, facts=facts)['options']['close']), 6)

    def test_the_guard_drops_close_all_only_when_no_place_is_left(self):
        from mw_integration_agent import review_proposal
        def choices(cap):
            server = bell2_server();forward = server.read(SETTLE, '', {'purpose': json.dumps({'forward': True, 'principal': [], 'loans': None})})
            with patch('mw_integration_agent.review_proposal.read_query', side_effect=server.read), \
                    patch('mw_integration_agent.receipt_api.close_quote', side_effect=server.quote):
                return [[l['loanId'] for l in c['loans']] for c in review_proposal.close_choices(
                    SETTLE, 'k', '12500', DAY, forward, review_proposal.Decimal('12000'), {}, {}, set(ALL6), cap)]
        self.assertEqual(choices(6), SINGLES5 + [ALL6])
        self.assertEqual(choices(2), [['N1'], ALL6])
        self.assertEqual(choices(1), [ALL6])
        self.assertEqual(choices(0), [])
        self.assertEqual(choices(-3), [])

    def test_switch_off_is_unchanged(self):
        off = bell2(config=OPTIONS)
        self.assertNotIn('close', off['options'])
        self.assertEqual(off, bell2(config=dict(OPTIONS, loan_settle_options_enabled=False)))
        self.assertIn('Remainder settles', request_text(off, 'English')[1])


class SettleCycleTests(unittest.TestCase):
    """Group 8 in the review cycle (harness of test_review_cycle_options; its own tests run there)."""
    setUp = cycle_fixture.OptionsCycleTests.setUp
    run_cycle = cycle_fixture.OptionsCycleTests.run_cycle
    reply = cycle_fixture.OptionsCycleTests.reply
    state = cycle_fixture.OptionsCycleTests.state
    posted_notice = cycle_fixture.OptionsCycleTests.posted_notice

    def close_request(self, switch=True):
        self.config.update(loan_settle_options_enabled=switch)
        self.proposal['receipt'] = dict(self.proposal['receipt'], amount='3300')
        self.proposal['facts'] = kathy()
        self.proposal['options'] = propose(kathy_server(quotes={'KA': {'planHash': HA, 'rebate': {'amount': '50', 'hasOpenLoan': True, 'offset': {'covered': '50'},
                                                                                                    'referrer': {'displayName': 'Lisa'}}},
                                                                 'KB': {'planHash': HB, 'rebate': None}}))['options']
        self.j.db.execute('UPDATE partner_reviews SET proposal=?', (json.dumps(self.proposal, sort_keys=True, ensure_ascii=False),));self.j.db.commit()
        self.current = dict(self.proposal)

    def detail(self):
        return self.j.db.execute('SELECT detail FROM partner_reviews').fetchone()[0]

    def test_an_approved_close_posts_once_and_reports_both_loans(self):
        self.close_request()
        self.reply('4 3');self.run_cycle();self.run_cycle()
        self.assertEqual((self.state(), self.submit.call_count), ('POSTED', 1))
        purpose = self.submit.call_args[0][1]['command']['plan']['purpose']
        self.assertEqual([p['loanId'] for p in purpose['principal']], ['KA', 'KB'])
        body = self.posted_notice()
        self.assertTrue(body.startswith('Recorded ฿3,300 from Test · 2 loans closed: ฿1,000 (15 Nov, 10%); ฿2,000 (9 Nov, 10%)\n'), body)
        self.assertIn('\nReferral rebate ฿50 (loan ฿1,000, 15 Nov): pending to Lisa', body)

    def test_a_changed_plan_or_day_passed_is_stale_and_says_no_loan_closed(self):
        from mw_integration_agent.receipt_rules import ReceiptInvalid
        self.close_request()
        self.chosen_plan.side_effect = ReceiptInvalid('PAY_FORWARD_PLAN_CHANGED')
        self.reply('4 3');self.run_cycle()
        self.assertEqual((self.state(), self.detail()), ('STALE', 'PAY_FORWARD_PLAN_CHANGED:CLOSE:2'))
        self.submit.assert_not_called()
        from mw_integration_agent.partner_notice import NoticeJournal
        notices = NoticeJournal(self.root / 'partner-notices.db')
        try:body = notices.db.execute("SELECT body FROM partner_notices WHERE event_key LIKE 'review-result:%:STALE'").fetchone()[0]
        finally:notices.close()
        self.assertTrue(body.endswith('Loans not closed: closing details changed. Nothing recorded. Close them in the app.'), body)

    def test_the_switch_turned_off_after_approval_is_manual(self):
        self.close_request()
        self.reply('4 3');self.config['partner_review_execution_enabled'] = False;self.run_cycle()
        self.assertEqual(self.state(), 'APPROVED')
        self.config.update(partner_review_execution_enabled=True, loan_settle_options_enabled=False);self.run_cycle()
        self.assertEqual(self.state(), 'MANUAL_REQUIRED');self.submit.assert_not_called()

    def test_an_uncertain_outcome_is_reconciled_by_status_only(self):
        self.close_request()
        self.submit.side_effect = TimeoutError();self.readback.return_value = False
        self.reply('4 3');self.run_cycle()
        self.assertEqual(self.state(), 'UNKNOWN')
        key = self.j.db.execute('SELECT id FROM partner_reviews').fetchone()[0]
        request = receipt_api.request_id('dev', key)
        self.status.return_value = {'kind': 'recorded', 'reviewId': key, 'financialMatch': True, 'originalOutcome': {'status': 'posted', 'paymentId': 'pwa:' + request}}
        self.readback.return_value = True
        self.run_cycle();self.run_cycle()
        self.assertEqual((self.state(), self.submit.call_count), ('POSTED', 1), 'never a second POST')

    def test_switch_off_four_asks_again(self):
        self.close_request(switch=False)
        self.proposal['options'] = {k: v for k, v in self.proposal['options'].items() if k != 'close'}
        self.j.db.execute('UPDATE partner_reviews SET proposal=?', (json.dumps(self.proposal, sort_keys=True, ensure_ascii=False),));self.j.db.commit()
        self.reply('4');self.run_cycle()
        self.assertEqual(self.state(), 'PENDING');self.submit.assert_not_called()


class SettleConfigTests(unittest.TestCase):
    def test_config(self):
        config = load_json(ROOT / 'config.example.json')
        self.assertIs(config['loan_settle_options_enabled'], False)
        validate_config(config)
        for change, message in (({'loan_settle_options_enabled': 'true'}, 'loan_settle_options_enabled must be boolean'),
                                ({'loan_settle_options_enabled': True}, 'requires pay_forward_options_enabled and receipt_payment_api_enabled')):
            with self.subTest(change), self.assertRaisesRegex(ConfigurationError, message):
                validate_config(dict(config, **change))


if __name__ == '__main__':
    unittest.main()
