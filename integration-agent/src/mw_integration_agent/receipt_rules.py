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

__all__ = ['BANGKOK', 'ReceiptInvalid', 'username', 'borrower_for', 'account_pattern', 'account_tail', 'match_account',
           'validate_receipt', 'outgoing_transfer', 'recipients', 'summary']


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


def borrower_for(profile, borrowers):
    name = username(profile.get('username'))
    matches = [b for b in borrowers if name and username(b['username']) == name]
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


def outgoing_transfer(value, accounts, senders, others=(), short=False):
    """R177: True only when a slip is certainly our own outgoing transfer (sent FROM one of our cash accounts), so it is no
    incoming payment. Every condition must hold; anything else, an exception included, is False (today's behaviour):
    1. a confirmed payment receipt;
    2. 2 to 5 printed numbers, exactly one of our active accounts fits them, the number that fits it is printed first (the
       sender), and no later number fits any of our accounts, active or not;
    3. `senders` ({cash account id: payer lines of its holder}) has lines for that account and the slip's payer name is an
       exact 'match' of one (near or unknown is not);
    4. the slip's payer name neither matches nor nears any of `others` (payer lines texts of the borrowers the slip could
       be from: the context borrower, or every candidate of a weak context).
    R192: `short` is the same short-mask relaxation as validate_receipt, so a short-printed sender is still recognised."""
    try:
        if value.get('is_payment_receipt') is not True or value.get('transfer_successful') is not True:
            return False
        numbers = value.get('account_numbers')
        if not isinstance(numbers, list) or not 2 <= len(numbers) <= 5 or any(not isinstance(n, str) for n in numbers):
            return False
        account = match_account(numbers, accounts, short=short)
        if not account_fits(numbers[0], account, short=short) or any(account_fits(n, a, short=short) for n in numbers[1:] for a in accounts):
            return False
        holder = lines(senders.get(account['id'])) if isinstance(senders, dict) else []
        slip = value.get('payer_name')
        if not holder or not isinstance(slip, str) or best(holder, slip) != 'match':
            return False
        return all(best(lines(text), slip) is None for text in others)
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
