"""Deterministic receipt rules. No model-supplied identity, SQL or delivery address."""
from __future__ import annotations

import html
import re
from datetime import date, datetime, timedelta
from decimal import Decimal, InvalidOperation

from .business_time import BANGKOK
from .config import ConfigurationError
from .graph_email import valid_email
from .payer_name import best, display, lines

__all__ = ['BANGKOK', 'ReceiptInvalid', 'username', 'usernames_of', 'borrower_for', 'account_pattern', 'account_tail', 'account_fits',
           'match_account', 'two_accounts', 'same_number', 'validate_receipt', 'outgoing_transfer', 'recipients', 'summary']


class ReceiptInvalid(ConfigurationError):
    pass


class SenderUnbound(ReceiptInvalid):
    """R151: the sender's id is in no conversation's participants (Instagram dropped it). Same code as an ambiguous
    binding; `taken` holds every username the directory binds to some id, so a caller can tell a free username."""

    def __init__(self, taken=()):
        super().__init__('IG_CONVERSATION_IDENTITY_AMBIGUOUS')
        self.taken = frozenset(taken)


def username(value):
    return str(value or '').strip().lstrip('@').casefold()


def usernames_of(borrower):
    """The borrower's Instagram usernames: the primary and, when the masters carry them (R234), the linked accounts."""
    return {username(borrower['username']), *(username(n) for n in borrower.get('linked') or [])} - {''}


def borrower_for(profile, borrowers):
    name = username(profile.get('username'))
    matches = [b for b in borrowers if name and name in usernames_of(b)]
    if len(matches) != 1 or matches[0]['enabled'] is not True:
        raise ReceiptInvalid('BORROWER_NOT_UNIQUELY_ENABLED')
    return matches[0]


def account_text(value):
    # Thai digits to Arabic, separators dropped, every mask character as 'x'; nothing else changed.
    value = str(value or '').strip().translate(str.maketrans('๐๑๒๓๔๕๖๗๘๙','0123456789'))
    value = re.sub(r'[\s\-().]', '', value).lower()
    return value.replace('*','x').replace('•','x').replace('●','x')


def account_pattern(value):
    # Preserve every printed mask; never invent hidden digits. Reject other text.
    value = account_text(value)
    return value if re.fullmatch(r'[0-9x]{8,15}', value) else ''


def account_tail(value):
    """R192: the digits of a short printed mask (1 to 3 mask characters followed only by 4 to 6 digits, 7 characters at
    most: 'x-9702', 'xxx9702', '*9702'), else ''. A mask is required: '9702', '...9702' and 'x-702' have no tail."""
    value = account_text(value)
    found = re.fullmatch(r'x{1,3}([0-9]{4,6})', value)
    return found.group(1) if found and len(value) <= 7 else ''


def account_fits(number, account, short=False):
    """True when a printed number (masks kept) fits the account's number or alternative number. R192: with `short` (the
    receipt_short_account_mask_enabled switch) a short mask (account_tail) also fits an unmasked number or alternative
    that ends with its digits; patterns of 8 to 15 characters keep the equal-length rule either way."""
    tail = account_tail(number) if short is True else ''
    pattern = '' if tail else account_pattern(number)
    if not tail and (not pattern or sum(c.isdigit() for c in pattern) < 4):
        return False
    for field in ('number', 'alternative'):
        candidate = account_pattern(account.get(field))
        if not candidate or 'x' in candidate:
            continue
        if tail:
            if candidate.endswith(tail):
                return True
        elif len(candidate) == len(pattern) and all(a == 'x' or a == b for a,b in zip(pattern,candidate)):
            return True
    return False


def two_accounts(value, short=False):
    """R235: (from, to) as printed, each '' when it is missing or too masked to compare with an account; the same number on
    both sides tells neither, so both are ''."""
    def usable(number):
        if not isinstance(number, str):
            return ''
        if short is True and account_tail(number):
            return number
        return number if sum(c.isdigit() for c in account_pattern(number)) >= 4 else ''
    sender, recipient = usable(value.get('from_account')), usable(value.get('to_account'))
    if sender and account_text(sender) == account_text(recipient):
        return '', ''
    return sender, recipient


def same_number(first, second):
    return account_text(first) == account_text(second)


def match_account(numbers, accounts, short=False):
    # Every printed number counts (no precedence); exactly one active account must fit.
    matches = set()
    for number in numbers:
        for account in accounts:
            if account['active'] is True and account_fits(number, account, short=short):
                matches.add(account['id'])
    if len(matches) != 1:
        raise ReceiptInvalid('RECIPIENT_UNKNOWN_OR_AMBIGUOUS')
    return next(a for a in accounts if a['id'] in matches)


THAI_BAHT = ('', 'THB', 'BAHT', 'บาท', '฿')


def validate_receipt(value, accounts, today=None, short=False):
    if value.get('is_payment_receipt') is not True:
        raise ReceiptInvalid('NOT_PAYMENT_RECEIPT')
    if value.get('transfer_successful') is not True:
        raise ReceiptInvalid('TRANSFER_NOT_CONFIRMED')
    today = today or datetime.now(BANGKOK).date()
    try:
        receipt_date = date.fromisoformat(value['date'])
    except (KeyError,ValueError,TypeError) as exc:
        raise ReceiptInvalid('DATE_UNREADABLE') from exc
    if receipt_date not in {today,today-timedelta(days=1)}:
        raise ReceiptInvalid('DATE_OUTSIDE_TODAY_YESTERDAY')
    clock=value.get('time')
    if (not isinstance(clock,str) or not re.fullmatch(r'(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,6})?)?',clock)):
        raise ReceiptInvalid('RECEIPT_TIME_UNREADABLE')
    clock=clock[:5]
    receipt_timestamp=f'{receipt_date.isoformat()}T{clock}+07:00'
    try:
        text = value['amount']
        # A correctly grouped thousands comma ("5,000.00", "1,234,567.89") is accepted; "5,00" or "1,2345" are not.
        if isinstance(text, str) and re.fullmatch(r'\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?', text):
            text = text.replace(',', '')
        if not isinstance(text, str) or not re.fullmatch(r'\d{1,12}(?:\.\d{1,2})?', text):
            raise ValueError()
        amount = Decimal(text)
        if amount <= 0:
            raise ValueError()
    except (KeyError,InvalidOperation,ValueError,TypeError) as exc:
        raise ReceiptInvalid('AMOUNT_UNREADABLE') from exc
    # A printed Thai-baht word or sign is THB (models sometimes return 'Baht' instead of the ISO code).
    if ' '.join(str(value.get('currency') or '').split()).upper() not in THAI_BAHT:
        raise ReceiptInvalid('EXPLICIT_NON_THB_CURRENCY')
    reference = re.sub(r'[\s-]','', str(value.get('reference') or '')).upper()
    if not re.fullmatch(r'[A-Z0-9]{6,100}',reference):
        raise ReceiptInvalid('REFERENCE_UNREADABLE')
    # Every printed number (sender and recipient); exactly one of our active accounts must fit. The
    # 'recipient_numbers' fallback reads journal rows extracted before R087 and is removed in a later release.
    numbers = value.get('account_numbers', value.get('recipient_numbers'))
    if not isinstance(numbers,list) or not 1 <= len(numbers) <= 5 or any(not isinstance(n,str) for n in numbers):
        raise ReceiptInvalid('RECIPIENT_UNREADABLE')
    account = match_account(numbers,accounts,short=short)
    return {'date':receipt_date.isoformat(),'time':clock,'timestamp':receipt_timestamp,
            'payment_fields':{'Payment Date':receipt_date.isoformat(),'Created At':receipt_date.isoformat()+' '+clock},
            'amount':f'{amount:.2f}',
            'reference':reference,'account_id':account['id'],'account_label':account['label'],
            # R095: the slip payer name as printed ('' when absent); a proposal fact, never a financial one.
            'payer_name':display(value.get('payer_name'))}


def outgoing_transfer(value, accounts, senders, short=False):
    """R177: True only when a slip is certainly money leaving one of our own cash accounts, so it is no incoming payment.
    Every condition must hold; anything else, an exception included, is False (the slip is processed):
    1. a confirmed payment receipt;
    2. 2 to 5 printed numbers, and the first (the sender) fits one or more of our active accounts;
    3. `senders` ({cash account id: payer lines of its holder}) has lines for such an account and the slip's payer name is
       an exact 'match' of one (near or unknown is not).
    R234 (owner, 22 December 2026): whose name is saved on a borrower no longer matters (a holder's name saved there made
    loan payouts look like payments), and a transfer to another of our own accounts is ignored too.
    R192: `short` is the same short-mask relaxation as validate_receipt, so a short-printed sender is still recognised."""
    try:
        if value.get('is_payment_receipt') is not True or value.get('transfer_successful') is not True:
            return False
        numbers, slip = value.get('account_numbers'), value.get('payer_name')
        if (not isinstance(numbers, list) or not 2 <= len(numbers) <= 5 or any(not isinstance(n, str) for n in numbers)
                or not isinstance(slip, str) or not isinstance(senders, dict)):
            return False
        return any(a['active'] is True and account_fits(numbers[0], a, short=short) and best(lines(senders.get(a['id'])), slip) == 'match'
                   for a in accounts)
    except Exception:
        return False


def recipients(partners):
    # Owner selected all Partners' Email + Language Preference; IG opt-in is irrelevant here.
    grouped = {}
    for p in partners:
        email = str(p.get('email') or '').strip().lower()
        if not valid_email(email):
            continue
        if p.get('language') not in ('English','ไทย'):
            raise ReceiptInvalid('PARTNER_LANGUAGE_UNSUPPORTED')
        item = grouped.setdefault(email, {'email':email,'languages':set(),'partner_ids':[]})
        item['languages'].add(p['language'])
        item['partner_ids'].append(p['id'])
    if not grouped:
        raise ReceiptInvalid('NO_PARTNER_EMAIL')
    return [{**v,'languages':sorted(v['languages']),'partner_ids':sorted(v['partner_ids'])}
            for _,v in sorted(grouped.items())]


def summary(receipt, borrower, languages):
    blocks=[]
    # Older accepted records retain their original evidence; never synthesize a missing time.
    when=html.escape(receipt['date']+' '+receipt['time'][:5]+' (UTC+07:00)' if receipt.get('time') else receipt['date'])
    for language in languages:
        name=borrower.get('name_th' if language=='ไทย' else 'name_en') or borrower['id']
        name, account, reference = map(html.escape,(name,receipt['account_label'],receipt['reference']))
        amount=f"{Decimal(receipt['amount']):,.2f}"
        if language=='ไทย':
            blocks.append(f'<p>ได้รับสลิปการชำระเงินจาก {name} จำนวน {amount} บาท เข้าบัญชี {account}</p>'
                          f'<p>วันเวลาตามสลิป: {when} · เลขอ้างอิง: {reference}</p>'
                          '<p>ผ่านการตรวจสอบเบื้องต้นแล้ว ยังไม่ได้สร้างรายการชำระเงิน กรุณาตรวจสอบยอดเข้าบัญชี</p>')
        else:
            blocks.append(f'<p>Received a payment receipt from {name} for {amount} baht into {account}.</p>'
                          f'<p>Receipt date/time: {when} · Reference: {reference}</p>'
                          '<p>Basic receipt checks passed. No payment record has been created. Please verify the bank credit.</p>')
    subject='สรุปสลิปการชำระเงิน' if languages==['ไทย'] else 'Payment receipt summary'
    return subject,'<hr>'.join(blocks)
