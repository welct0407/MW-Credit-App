#!/usr/bin/env python3
"""Group alerts on invented chats: the real request, the real model when a credential is there, the alert as it would be stored.

It runs the group chat summary's own cycle (group_chat_summary, group_alerts) on invented conversations with everything
around it replaced: the Instagram answer is made here, the state is an in-memory SQLite, the summary is posted nowhere, and
no audit row, file or lock is written. Only --call leaves this process, for the model API alone.

  --show              print the requests (the system text once); no model
  --answers FILE      take the alert objects from FILE ({"promise": {"needed": ...}, ...}); no model
  --call CONFIG       one paid model call per case, with the model, effort and federation settings of CONFIG (on the VM,
                      with its identity). Nothing else of CONFIG is used. Only when the owner has asked for it
  --case NAME         only this case (may be repeated)

Prints each chat, what is expected, the alert and the token counts. From integration-agent/: PYTHONPATH=src
"""
import argparse
import json
import sqlite3
from datetime import datetime, timedelta
from pathlib import Path

from mw_integration_agent import group_alerts, group_chat_summary as summary
from mw_integration_agent.business_time import BANGKOK
from mw_integration_agent.config import load_json
from mw_integration_agent.conversation_poll import POLL_TABLES_SQLITE
from mw_integration_agent.state import GROUP_CHAT_ALERTS_SQLITE, GROUP_CHAT_SUMMARY_STATE_SQLITE

TODAY = datetime(2026, 12, 29, tzinfo=BANGKOK)  # a Tuesday
ACCOUNT, PARTNER, BORROWER = '999', '10', '20'
SPEAKERS = {ACCOUNT: 'MW Credit', PARTNER: 'Paula (partner)', BORROWER: 'Anna (borrower)'}
MASTER = {'borrowers': [{'id': 'B-1', 'username': 'anna_invented', 'name_en': 'Anna', 'enabled': True, 'referrer': None}],
          'partners': [{'id': 'P-1', 'username': 'paula_invented'}], 'partner_names': {'P-1': 'Paula'}, 'accounts': []}
MEMBERS = [{'id': ACCOUNT, 'username': 'mw_invented'}, {'id': PARTNER, 'username': 'paula_invented'}, {'id': BORROWER, 'username': 'anna_invented'}]
SETTINGS = ('group_chat_summary_model', 'group_chat_summary_effort', 'chat_relay_wif_organization_id', 'chat_relay_wif')
PROMISED = (0, '18:41', 'promise', '**Anna** — 18:40 Bangkok: Anna says they will transfer today\'s ฿500 tonight (no time stated). Awareness only.')

# name: (expected, earlier alerts, chat). A chat line: (day from today, Bangkok time, sender, text, English, new?).
CASES = {
    'promise': ('an alert: a promise with an amount and a time, tied to the closing agreed yesterday', [], [
        (-1, '19:10', ACCOUNT, 'สรุปปิดยอด 3,500 ภายในวันที่ 29 นะคะ', 'So: close the ฿3,500 balance by the 29th.', False),
        (-1, '19:22', BORROWER, 'โอเคค่ะ ตกลงตามนั้น', 'OK, agreed.', False),
        (0, '09:00', PARTNER, '500', 'the daily amount', False),
        (0, '18:40', BORROWER, 'เดี๋ยวสามทุ่มโอนให้ 3,500 เลยนะคะ รอแฟนกลับบ้านก่อน', 'I will transfer the 3,500 at 9 pm, once my husband is home.', True)]),
    'cannot-pay': ('an alert: a decision, with what is missing said plainly', [], [
        (-1, '09:00', PARTNER, '500', 'the daily amount', False),
        (-1, '20:15', BORROWER, 'วันนี้ขอไม่ส่งนะคะ พรุ่งนี้ส่งสองวันรวมเลย', 'I will not pay today; tomorrow I will pay both days together.', False),
        (0, '09:00', PARTNER, '500', 'the daily amount', False),
        (0, '19:30', BORROWER, 'วันนี้ก็ยังไม่มีค่ะ ร้านปิด ขอเลื่อนไปก่อนได้ไหมคะ', 'I still have nothing today, the shop is closed. Can it be postponed?', True)]),
    'arrangement': ('an alert: the terms, and whether Anna agreed', [], [
        (0, '09:00', PARTNER, '500', 'the daily amount', False),
        (0, '16:05', BORROWER, 'วันนี้มีแค่ 200 ค่ะ', 'I only have 200 today.', False),
        (0, '17:20', PARTNER, 'งั้นวันนี้โอน 200 ก่อน ที่เหลือ 300 รวมกับของพรุ่งนี้ ก่อนหกโมงเย็นนะ', 'Then 200 today, and the other 300 with tomorrow\'s, before 6 pm.', True)]),
    'chase': ('NO alert: Paula chases, Anna has not answered', [], [
        (-1, '09:00', PARTNER, '500', 'the daily amount', False),
        (-1, '18:30', BORROWER, 'โอนแล้วค่ะ', 'Transferred.', False),
        (0, '09:00', PARTNER, '500', 'the daily amount', False),
        (0, '20:02', PARTNER, '@anna_invented วันนี้ยังไม่เห็นยอดเลย', '@Anna, nothing has arrived today.', True),
        (0, '20:04', PARTNER, 'ตอบหน่อยนะ', 'Please answer.', True)]),
    'ping': ('NO alert: a ping without a word', [], [
        (-1, '19:00', BORROWER, 'พรุ่งนี้น่าจะมีเงินเข้าค่ะ', 'Some money should come in tomorrow.', False),
        (0, '09:00', PARTNER, '500', 'the daily amount', False),
        (0, '16:54', PARTNER, '@anna_invented', '@Anna', True)]),
    'demand': ('NO alert: clear it today, no answer yet', [], [
        (-1, '09:00', PARTNER, '1500', 'the daily amount with what is behind', False),
        (-1, '22:10', BORROWER, 'ดึกๆ โอนให้นะคะ', 'I will transfer late tonight.', False),
        (0, '09:00', PARTNER, '2000', 'the daily amount with what is behind', False),
        (0, '16:54', PARTNER, '@anna_invented วันนี้ต้องเคลียร์ยอดให้หมดนะคะ', '@Anna, the balance must be cleared today.', True)]),
    'demand-again': ('NO alert: firmer, still no threat and no answer', [], [
        (0, '09:00', PARTNER, '2000', 'the daily amount with what is behind', False),
        (0, '16:54', PARTNER, '@anna_invented วันนี้ต้องเคลียร์ยอดให้หมดนะคะ', '@Anna, the balance must be cleared today.', False),
        (0, '19:30', PARTNER, 'ส่งยอดก่อนสองทุ่มนะคะ ต้องส่งทุกวันนะ', 'Send it before 8 pm. It is due every day.', True)]),
    'answer': ('an alert: Anna says yes, and to what', [], [
        (-1, '22:10', BORROWER, 'ดึกๆ โอนให้นะคะ', 'I will transfer late tonight.', False),
        (0, '09:00', PARTNER, '2000', 'the daily amount with what is behind', False),
        (0, '16:54', PARTNER, '@anna_invented วันนี้ต้องเคลียร์ยอดให้หมดนะคะ', '@Anna, the balance must be cleared today.', False),
        (0, '16:58', BORROWER, 'ได้ค่ะ', 'Yes.', True)]),
    'repeat': ('NO alert: the same promise, already told', [PROMISED], [
        (0, '09:00', PARTNER, '500', 'the daily amount', False),
        (0, '18:40', BORROWER, 'คืนนี้โอนให้นะคะ', 'I will transfer tonight.', False),
        (0, '20:31', BORROWER, 'เดี๋ยวคืนนี้โอนค่ะ', 'I will transfer later tonight.', True)]),
    'escalation': ('an alert: the threat, tied to the chase', [], [
        (-1, '18:30', BORROWER, 'โอนแล้วค่ะ', 'Transferred.', False),
        (0, '09:00', PARTNER, '500', 'the daily amount', False),
        (0, '20:02', PARTNER, '@anna_invented วันนี้ยังไม่เห็นยอดเลย', '@Anna, nothing has arrived today.', False),
        (0, '20:04', PARTNER, 'ตอบหน่อยนะ', 'Please answer.', False),
        (0, '22:10', PARTNER, 'ถ้าคืนนี้ไม่ตอบ พรุ่งนี้เช้าจะไปหาที่ร้านนะ', 'If you do not answer tonight, I will come to the shop tomorrow morning.', True)]),
    'asks-owner': ('an alert: Paula asks MW Credit, in the middle of a chase', [], [
        (0, '09:00', PARTNER, '500', 'the daily amount', False),
        (0, '20:02', PARTNER, '@anna_invented วันนี้ยังไม่เห็นยอดเลย', '@Anna, nothing has arrived today.', False),
        (0, '20:40', PARTNER, '@mw_invented ไม่ตอบเลย เอายังไงต่อดีคะ', '@MW Credit, no answer at all. What should we do next?', True)]),
}


def moment(day, clock):
    return (TODAY + timedelta(days=day, hours=int(clock[:2]), minutes=int(clock[3:]))).timestamp()


class Instagram:
    """The one conversation-list answer the cycle asks for."""
    def __init__(self, chat):
        messages = [{'id': f'm{i}', 'created_time': datetime.fromtimestamp(moment(day, at), BANGKOK).isoformat(), 'from': {'id': sender}, 'message': text}
                    for i, (day, at, sender, text, _, _) in enumerate(chat)]
        self.answer = {'data': [{'id': 'invented', 'participants': {'data': MEMBERS}, 'messages': {'data': messages[::-1]}}]}

    def request(self, path, query=None):
        return self.answer


def run_case(case, config, model_call):
    """(stored alert or None, the run's result) of one case through summary.cycle()."""
    _, told, chat = case
    db = sqlite3.connect(':memory:')
    db.row_factory = sqlite3.Row
    db.executescript(POLL_TABLES_SQLITE + GROUP_CHAT_SUMMARY_STATE_SQLITE + GROUP_CHAT_ALERTS_SQLITE)
    newest, first = moment(*chat[-1][:2]), min(moment(*line[:2]) for line in chat if line[5])
    # As if everything before the first new line had been read: that is what the overlap leaves.
    db.execute('INSERT INTO group_chat_summary_state(conversation_id,changed_at,last_text_at,summarised_at) VALUES (?,?,?,?)',
               ('invented', newest, newest, first - 1 + group_alerts.OVERLAP_SECONDS))
    key = summary.conversation_key('invented')
    for index, (day, at, category, text) in enumerate(told):
        db.execute("INSERT INTO group_chat_alerts VALUES (NULL,?,?,?,?,'[\"Anna\"]',?,?,'awareness')", (str(index), key, moment(day, at), moment(day, at), category, text))
    db.commit()
    result = summary.cycle(config, Instagram(chat), lambda: MASTER, db, newest + 15, model_call, lambda config, value: 'stored', clock=lambda: 0.0)
    row = db.execute('SELECT category,alert FROM group_chat_alerts ORDER BY id LIMIT 1 OFFSET ?', (len(told),)).fetchone()
    return (row['category'], row['alert']) if row else None, result


def settings(given):
    """The run's configuration: the named settings of `given` only, so no database, state directory or endpoint is known."""
    return {'group_chat_summary_model': 'claude-opus-5-6', **{name: given[name] for name in SETTINGS if name in given}, 'instagram_account_id': ACCOUNT,
            'group_chat_summary_enabled': True, 'group_chat_summary_cutoff': '2026-12-01T00:00:00+07:00', 'group_chat_alerts_enabled': True,
            'group_chat_alerts_cutoff': '2026-12-01T00:00:00+07:00'}


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument('--show', action='store_true')
    mode.add_argument('--answers', type=Path)
    mode.add_argument('--call', metavar='CONFIG', type=Path)
    parser.add_argument('--case', action='append', choices=list(CASES))
    args = parser.parse_args(argv)
    config = settings(load_json(args.call) if args.call else {})
    answers = json.loads(args.answers.read_text(encoding='utf-8')) if args.answers else {}
    totals, failed = {}, 0
    for number, name in enumerate(args.case or CASES):
        expected, _, chat = CASES[name]

        def model_call(config, text, alerts=None, usage=None, name=name, number=number):
            if args.call:
                return summary.summarise(config, text, alerts=alerts, usage=usage)
            if args.show:
                if not number:
                    print('SYSTEM\n' + summary.body(text, 'x', 'low', alerts)['system'])
                print(f'\nUSER ({name})\n{text}')
            quiet = {'needed': False, 'category': 'none', 'text': '', 'need': 'none', 'need_text': ''}
            return {'relevant': False, 'points': [], 'latest': {'th': '', 'en': ''}, 'headline': {'th': '', 'en': ''}, 'alert': answers.get(name, quiet)}
        if args.show:
            run_case(CASES[name], config, model_call)
            continue
        print(f'\n== {name}: expected {expected}')
        for day, at, sender, text, english, new in chat:
            print(f"  {'NEW' if new else '   '} {TODAY + timedelta(days=day):%d %b} {at} {SPEAKERS[sender]}: {text}  [{english}]")
        stored, result = run_case(CASES[name], config, model_call)
        for error in result['errors']:
            failed += 1
            print('  ERROR', error['error'])
        print('  ->', f'({stored[0]}) {stored[1]}' if stored else 'no alert')
        for usage in result['usage']:
            print('  tokens', usage)
            totals = {field: totals.get(field, 0) + value for field, value in usage.items()}
    if totals:
        print('\ntokens in all', totals)
    return 1 if failed else 0


if __name__ == '__main__':
    raise SystemExit(main())
