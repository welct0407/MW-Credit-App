"""R234 (owner, 22 December 2026): decide a group slip by who the people are, not by how many members the group has.

On with `receipt_people_rules_enabled`. The rules, in the owner's words where they matter:
- Our own accounts (the business account and `receipt_service_usernames`, for example the account that sends the
  acknowledgements) are nobody: they never count as members and their messages are never slips.
- A borrower's linked Instagram accounts (public.borrower_ig_accounts, state linked) are that one borrower.
- The forwarders are both partners (`receipt_forwarder_partner_id` and `receipt_forwarder_partner_ids`).
- A referrer is a borrower whom another borrower names in "Ref Referrer". "Referrer wouldn't send her own payment to a
  borrower's group": in a group with a borrower they referred, a referrer is never the payer, only a poster, whatever name
  the slip carries. In a group without one, the referrer is an ordinary borrower.
- One borrower left: the group decides. Two or more: the payer name (or the nickname) chooses among them.
- A partner's account is a forwarder even when somebody saved it on a borrower by mistake.
Anything unclear (a member without a name, a borrower who is switched off, a referrer loop, a member who both refers
and is referred in the same group) stays UNIDENTIFIED, which is never posted without a Reviewer.
"""
from .receipt_rules import username, usernames_of


def rules_on(config):
    return isinstance(config, dict) and config.get('receipt_people_rules_enabled') is True


def unhandled_on(config):
    return rules_on(config) and config.get('receipt_unhandled_review_enabled') is True


def service_names(config):
    names = [config.get('receipt_group_account_username'), *(config.get('receipt_service_usernames') or [])]
    return {username(n) for n in names} - {''}


def forwarder_names(config, master):
    """The Instagram usernames of the forwarding partners; a missing or shared username names nobody."""
    wanted = {config.get('receipt_forwarder_partner_id'), *(config.get('receipt_forwarder_partner_ids') or [])} - {None}
    names = [username(p['username']) for p in master['partners']]
    return {username(p['username']) for p in master['partners']
            if p['id'] in wanted and username(p['username']) and names.count(username(p['username'])) == 1}


def person(name, master):
    """The one borrower (switched on or off) who owns this username, or None."""
    name = username(name)
    found = [b for b in master['borrowers'] if name and name in usernames_of(b)]
    return found[0] if len(found) == 1 else None


def referred_by(borrower, master):
    """The borrowers, switched on or off, who name this borrower as their referrer."""
    return [b for b in master['borrowers'] if b['id'] != borrower['id'] and b.get('referrer') and b['referrer'] == borrower['id']]


def subjects_of(people):
    """(subjects, referrer ids) of the borrowers in one group: a borrower another member names as referrer is no subject."""
    ids = {b['id'] for b in people}
    referrers = {b['referrer'] for b in people if b.get('referrer') in ids and b['referrer'] != b['id']}
    return [b for b in people if b['id'] not in referrers], referrers


def seen_borrowers(config, master, participants, messages):
    """Usernames of borrowers who wrote in the group but whom Instagram no longer lists as participants (R151)."""
    listed = {username(p.get('username')) for p in participants}
    found = set()
    for message in messages:
        source = message.get('from') if isinstance(message, dict) else None
        name = username(source.get('username')) if isinstance(source, dict) else ''
        if name and name not in listed and person(name, master):
            found.add(name)
    return sorted(found)


def decide(config, master, participants, sender, sender_name='', seen=()):
    """Who a slip of this group belongs to: {'outcome', 'borrower', 'candidates', 'poster'}.

    outcome: IGNORED (one of our accounts), BORROWER / SENDER (a borrower posts; SENDER when Instagram does not list them),
    FORWARDED (a partner or a referrer posts and one borrower is left), CANDIDATES (two or more are left) or UNIDENTIFIED.
    seen: usernames that count as members although Instagram does not list them (seen_borrowers).
    """
    sender, business = str(sender), str(config['instagram_account_id'])
    ids = [str(p.get('id', '')) for p in participants]
    names = [username(p.get('username')) for p in participants]
    listed = dict(zip(ids, names))
    name = listed.get(sender) or username(sender_name)
    ours = service_names(config)

    def result(outcome, borrower=None, candidates=(), poster=None):
        return {'outcome': outcome, 'borrower': borrower, 'candidates': list(candidates), 'poster': poster}
    if sender == business or name in ours:
        return result('IGNORED')
    clear = (len(set(ids)) == len(ids) and len(set(names)) == len(names) and all(i.isdigit() for i in ids) and all(names)
             and listed.get(business) == username(config.get('receipt_group_account_username')))
    partners = forwarder_names(config, master)
    people = {}
    for member in [n for n in names if n not in ours | partners] + [username(n) for n in seen]:
        found = person(member, master)
        if found:
            people.setdefault(found['id'], found)
    subjects, referrers = subjects_of(list(people.values()))
    poster = None if name in partners else person(name, master)
    if poster and poster['id'] not in referrers:
        # A borrower's own slip needs no clear group: the sender decides, as in their own chat.
        if poster['enabled'] is True:
            return result('BORROWER' if sender in listed else 'SENDER', poster, poster='borrower')
        return result('UNIDENTIFIED')
    role = 'referrer' if poster else 'partner' if name in partners else None
    chain = any(b['id'] in referrers and b.get('referrer') in referrers for b in people.values())
    if role is None or chain or not clear or not subjects or any(b['enabled'] is not True for b in subjects):
        return result('UNIDENTIFIED')
    if len(subjects) == 1:
        return result('FORWARDED', subjects[0], poster=role)
    return result('CANDIDATES', None, subjects, role)
