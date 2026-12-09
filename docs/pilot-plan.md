# Pilot plan: one organisation, four weeks

The roadmap's last milestone: run burrow-server for a real organisation for a month, measure what it does, and publish what they say. This is the plan, written before a partner is found so the measures can't be chosen afterwards to look good.

## Who it's for

A small archive with footage of its own subject scattered across public sites, and no one with time to search for it every week:

- a local or county historical society;
- a university special collections or film archive;
- a research group collecting public video on one topic.

They need one person (the **archive contact**) for about an hour a week, and somewhere to run it: a spare PC, a small server, or a Docker host. No footage leaves their machine; burrow-server only reads public sites.

## What they get

- Watchlists for their subject on the Internet Archive, the Library of Congress, Wikimedia Commons, YouTube (records only) and any feeds they follow.
- Matching footage kept with its source record, checksums, and a rights status; anything a source restricts is recorded but never downloaded.
- A rights review queue where their contact clears or withdraws items, with the decision on record.
- Monthly fixity checks, and BagIt bags for their preservation system (Archivematica or another).
- Everything stays theirs: the catalogue is a SQLite file, the footage is plain files in folders, and `backup` copies the lot.

## Schedule

| Week | What happens | Who |
|---|---|---|
| 0, setup (about 2 hours) | Install (Docker, Linux service or Windows task). Write 2 to 4 watchlists together from their subject's names, places, dates and words to exclude. Run `check` on each to see what would be kept, and adjust. **Baseline:** the contact times a normal manual search for 30 minutes and counts how many candidate items they looked at, which gives their own minutes per item. | Both |
| 1 | The archive runs every 6 hours. The contact opens the dashboard twice: rights review, and a look at what was kept and why. | Contact |
| 2 | 30-minute check-in: false matches and misses. Tighten `--exclude` or add terms. Any changes are noted with their date, so later weeks can be compared. | Both |
| 3 | Normal running. Bag a few cleared items and try them in their preservation system (or validate them with bagit-python if they don't have one). | Contact |
| 4 | `verify --report` for a fixity check, `pilot-report --since <start> --minutes-per-item <baseline>`, and a 30-minute feedback conversation. | Both |

## What is measured

All but one of these come from `burrow-server pilot-report`, which counts them from the catalogue's recorded runs, items, files and events. Nothing is filled in by hand.

| Measure | Where it comes from | What would count as success |
|---|---|---|
| Items screened | `runs.new`: every new item the rules decided on, each with its reason | Steady over the month (sources kept answering) |
| Relevant items kept | items kept vs set aside; the contact's sample of 20 kept and 20 set aside, marked right or wrong | At least 8 of 10 kept items relevant; no important miss in the set-aside sample |
| Rights problems caught | items the source restricts (never downloaded) plus items people withdrew | Every withdrawal or restriction recorded with who and why; nothing downloaded that was restricted |
| Review effort | rights decisions made, median days from found to decision, items still waiting | The queue doesn't grow week on week |
| Files intact | download failures, fixity check result | 0 changed or missing files at the end; every failure visible on the dashboard |
| Hand-off | bags made, and whether their preservation system accepted them | At least one bag accepted (or validated) |
| Time saved (estimate) | items screened × the contact's own minutes per item from week 0 | Reported as an estimate with its baseline, never as a measurement |

Anything that goes wrong goes in the report too: source outages, false matches, a bag that was refused.

## Feedback questions (week 4)

1. What did it find that you didn't already have?
2. What did it keep that it shouldn't have, and what did it miss?
3. Was the rights review clear? Did you ever disagree with the status it gave?
4. How long did your weekly look take?
5. Would you keep running it? What would stop you?
6. May we quote you and name your organisation in the README? (Their choice; anonymous is fine.)

## Afterwards

- The pilot report and their answers (as they approve them) go in the README.
- Problems found become issues and fixes, with the version that fixed them.
- They keep the archive. If they stop, `backup` gives them the catalogue and settings, and the footage is already in plain folders.

## Rules for the pilot

- Only public sources; their own collections are never uploaded anywhere.
- No real names, addresses or contact details in anything published without written consent.
- burrow-server never deletes their footage. Fixity problems are reported for a person to fix.

## A short note to send

> burrow-server is a small program that watches public video sites (the Internet Archive, the Library of Congress, Wikimedia Commons and others) for footage about your subject, keeps what matches with its source record and rights status, checks the files every month, and can hand them to Archivematica as BagIt bags. It runs on your own computer. I'm looking for one organisation to try it for four weeks, about an hour a week of your time, with the setup done together. At the end you get a report of what it found and a copy of everything; I'd like your honest feedback on what worked and what didn't. Would you be interested in a 20-minute call?
