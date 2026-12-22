"""R192 (owner, 30 November 2026): a slip that prints only a short mask of the receiving account ('x-9702') fits an
account whose number ends with those digits, behind receipt_short_account_mask_enabled (default off). Patterns of 8 to 15
characters keep the equal-length rule; every printed number still counts and exactly one active account must fit.
Synthetic accounts, names and identities only."""
import contextlib
import io
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from mw_integration_agent import cli
from mw_integration_agent.config import ConfigurationError, load_json, validate_config
from mw_integration_agent.receipt_hold import held_text
from mw_integration_agent.receipt_rules import ReceiptInvalid, account_fits, account_tail, match_account, outgoing_transfer, validate_receipt
from test_config import ROOT
from test_payer_resolution import PayerBase, borrower, slip
from test_payer_resolution import master as payer_master
from test_receipts import master, receipt

ON = 'receipt_short_account_mask_enabled'
OURS = 'xxx-x-x6789-x'                 # fits 1234567890 by the equal-length rule
OTHER = '987-6-54321-0'                # nobody's account of ours
HOLDER = 'นางสาว ทดลอง บัญชีเรา'
SENDERS = {'a': 'ทดลอง บัญชีเรา'}


class TailTests(unittest.TestCase):
    def test_tail_needs_a_mask_and_four_to_six_digits_in_seven_characters(self):
        for printed, tail in (('x-7890', '7890'), ('X-7890', '7890'), ('*7890', '7890'), ('x-๗๘๙๐', '7890'), ('xxx4567', '4567'),
                              ('• 7890', '7890'), ('x123456', '123456')):
            with self.subTest(printed):
                self.assertEqual(account_tail(printed), tail)
        for printed in ('7890', '...7890', 'x-890', 'xxxx7890', 'x-7890-x', 'xxx123456', 'x-78a0', '', None):
            with self.subTest(printed):
                self.assertEqual(account_tail(printed), '')


class RuleTests(unittest.TestCase):
    def test_switch_off_keeps_todays_rule(self):
        accounts = master()['accounts']
        for printed in ('x-7890', '*7890', 'xxx4567'):
            with self.subTest(printed), self.assertRaisesRegex(ReceiptInvalid, 'RECIPIENT_UNKNOWN_OR_AMBIGUOUS'):
                match_account([printed], accounts)
            self.assertFalse(account_fits(printed, accounts[0]))
            # Only a strict True turns it on.
            self.assertFalse(account_fits(printed, accounts[0], short='true'))

    def test_short_mask_fits_the_end_of_the_number_or_alternative(self):
        accounts = master()['accounts']
        # 1234567890 ends 7890; the alternative 0891234567 ends 4567.
        for printed in ('x-7890', 'X-7890', '*7890', 'x-๗๘๙๐', 'xxx4567', 'x-34567', 'x234567'):
            with self.subTest(printed):
                self.assertEqual(match_account([printed], accounts, short=True)['id'], 'a')

    def test_short_mask_without_a_fit_still_raises(self):
        accounts = master()['accounts']
        for printed in ('7890', '...7890', 'x-890', 'xxxx7890', 'x-7890-x', 'x-78901', 'x-1234'):
            with self.subTest(printed), self.assertRaisesRegex(ReceiptInvalid, 'RECIPIENT_UNKNOWN_OR_AMBIGUOUS'):
                match_account([printed], accounts, short=True)

    def test_long_patterns_keep_the_equal_length_rule(self):
        accounts = master()['accounts']
        self.assertEqual(match_account(['xxx1234567'], accounts, short=True)['id'], 'a')
        for printed in ('xxxxxxx890', '089123456', 'xxxxx7890', 'xxxxxxxx7890'):
            with self.subTest(printed), self.assertRaises(ReceiptInvalid):
                match_account([printed], accounts, short=True)

    def test_two_fitting_or_an_inactive_account_raises(self):
        accounts = master()['accounts']
        accounts.append({**accounts[0], 'id': 'other', 'number': '9994567890', 'alternative': ''})
        with self.assertRaisesRegex(ReceiptInvalid, 'RECIPIENT_UNKNOWN_OR_AMBIGUOUS'):
            match_account(['x-7890'], accounts, short=True)
        # Only the inactive account fits: no match.
        alone = [{**master()['accounts'][0], 'active': False}]
        with self.assertRaisesRegex(ReceiptInvalid, 'RECIPIENT_UNKNOWN_OR_AMBIGUOUS'):
            match_account(['x-7890'], alone, short=True)
        # An inactive second account never makes a short mask ambiguous.
        accounts[1]['active'] = False
        self.assertEqual(match_account(['x-7890'], accounts, short=True)['id'], 'a')

    def test_incident_shape_long_sender_and_short_recipient(self):
        # The sender's masked number fits none of ours; the recipient is printed as a short mask (synthetic numbers).
        accounts = [*master()['accounts'], {'id': 'd', 'label': 'Synthetic TTB', 'active': True, 'number': '7610009702', 'alternative': ''}]
        r = receipt();r['account_numbers'] = ['xxx-xxx904-5', 'x-9702']
        self.assertEqual(validate_receipt(r, accounts, short=True)['account_id'], 'd')
        self.assertEqual(validate_receipt(r, accounts, short=True)['account_label'], 'Synthetic TTB')
        with self.assertRaisesRegex(ReceiptInvalid, 'RECIPIENT_UNKNOWN_OR_AMBIGUOUS'):
            validate_receipt(r, accounts)
        # No precedence: a short mask of one account and a full number of another stay ambiguous.
        r['account_numbers'] = ['x-9702', '0891234567']
        with self.assertRaisesRegex(ReceiptInvalid, 'RECIPIENT_UNKNOWN_OR_AMBIGUOUS'):
            validate_receipt(r, accounts, short=True)


class OutgoingTests(unittest.TestCase):
    def value(self, numbers):
        return slip(HOLDER, account_numbers=list(numbers))

    def test_short_printed_sender_is_recognised_only_with_the_switch(self):
        accounts = payer_master()['accounts']
        self.assertTrue(outgoing_transfer(self.value(('x-7890', OTHER)), accounts, SENDERS, short=True))
        self.assertFalse(outgoing_transfer(self.value(('x-7890', OTHER)), accounts, SENDERS))
        # Ours printed last: never outgoing. R234: a later number that is also ours is a transfer between our accounts.
        self.assertFalse(outgoing_transfer(self.value((OTHER, 'x-7890')), accounts, SENDERS, short=True))
        self.assertTrue(outgoing_transfer(self.value((OURS, 'x-7890')), accounts, SENDERS, short=True))


class ProcessTests(PayerBase):
    def test_short_mask_holds_off_and_validates_on(self):
        people = payer_master(borrower('b1', 'borrower', 'สมชาย ใจดี'))
        off = self.run_job(self.webhook('m1'), people, slip(account_numbers=['x-7890'], reference='SYNSHORTM1'))
        self.assertEqual((off['status'], off['detail']), ('REVIEW', 'RECIPIENT_UNKNOWN_OR_AMBIGUOUS'))
        on = self.run_job(self.webhook('m2'), people, slip(account_numbers=['x-7890'], reference='SYNSHORTM2'),
                          config=dict(self.config, **{ON: True}))
        self.assertEqual(on['status'], 'VALIDATED')
        self.assertEqual(json.loads(on['result'])['receipt']['account_id'], 'a')


class HoldTextTests(unittest.TestCase):
    def test_label_shows_for_a_short_mask_only_with_the_switch(self):
        r = receipt();r['account_numbers'] = ['x-7890']
        job = {'id': 'j', 'detail': 'AMOUNT_UNREADABLE', 'created_at': 1760000000, 'result': json.dumps({'extraction': {**r, 'amount': ''}})}
        self.assertIn(' · TTB test\n', held_text(job, None, 'English', master()['accounts'], short=True)[1])
        self.assertNotIn('TTB test', held_text(job, None, 'English', master()['accounts'])[1])


class ConfigTests(unittest.TestCase):
    def setUp(self):
        self.config = load_json(ROOT / 'config.example.json')

    def test_strict_boolean_default_off_without_dependencies(self):
        self.assertIs(self.config[ON], False)
        validate_config(self.config)
        for value in (True, False):
            validate_config(dict(self.config, **{ON: value}))
        for value in ('true', 1, None, 'false'):
            with self.subTest(value), self.assertRaisesRegex(ConfigurationError, 'receipt_short_account_mask_enabled must be boolean'):
                validate_config(dict(self.config, **{ON: value}))

    def test_check_reports_the_switch(self):
        with tempfile.TemporaryDirectory() as folder:
            reports = []
            for value in (None, True):
                path = Path(folder) / 'config.json'
                config = dict(self.config) if value is None else dict(self.config, **{ON: value})
                path.write_text(json.dumps(config))
                out = io.StringIO()
                with patch('sys.argv', ['mw-integration-agent', 'check', '--config', str(path), '--catalogue', str(ROOT / 'service-catalogue.json')]), contextlib.redirect_stdout(out):
                    self.assertEqual(cli.main(), 0)
                reports.append(json.loads(out.getvalue())['activation']['receipt_short_account_mask'])
        self.assertEqual(reports, [False, True])


if __name__ == '__main__':
    unittest.main()
