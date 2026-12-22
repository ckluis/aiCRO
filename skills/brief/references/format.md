# brief.json

`scripts/check-brief.mjs` enforces this. A complete example is in `demo/brief/brief.json` at the root of the aiCRO project.

```jsonc
{
  "version": 2,
  "company": {
    "name": "", "url": "https://…", "date": "YYYY-MM-DD",
    "what": "One sentence: what it sells and to whom",
    "sells": "business | consumer | both"
  },

  "currentTarget": {                      // who the website speaks to now
    "who": "Bargain hunters after a one-time clean",
    "verdict": "right | partly | wrong | unclear",
    "why": "", "evidence": ["E1"]
  },

  "evidence": [{
    "id": "E1",
    "level": "record | bought | together | asking | market | guess",
    "customer": "Who it was. Needed for bought, together and asking. Same spelling each time",
    "kind": "What the page says they are, such as boat owner. Leave out if it does not say",
    "says": "What it shows, in one or two sentences",
    "source": "https://…",                // records: name the file or person instead
    "quote": "The exact words on the page. Use ... for words you leave out",
    "check": "confirmed | unconfirmed | wrong"
  }],

  "groups": [{                            // 3 to 6
    "id": "hosts", "name": "Short-term rental hosts", "who": "One sentence",
    "scores": {                           // whole numbers from 0 to 3
      "buys":  { "score": 2, "why": "", "evidence": ["E2"] },
      "need":  { "score": 0, "why": "", "evidence": [] },
      "worth": { "score": 0, "why": "", "evidence": [] },
      "reach": { "score": 0, "why": "", "evidence": [] },
      "win":   { "score": 0, "why": "", "evidence": [] }
    }
  }],

  "decision": {
    "pick": "hosts",                      // must be the highest score
    "why": "Two sentences at most",
    "confirmedBy": null,                  // a name, once someone at the company agrees
    "override": { "by": "", "why": "" },  // only if a person saw the ranking and chose another group
    "wanted": { "evidence": ["R1"], "why": "" },  // instead of override: the pick is not on top, but a record shows the company asked for this work
    "notChasing": [{ "group": "", "why": "" }],  // only with evidence against them. [] is fine
    "wouldChange": [{ "ask": "", "flips": "", "to": "group id" }]  // "to" on at least one
  },

  "plan": {
    "trigger": "What makes them start looking",
    "today": "What they use now",
    "switch": "Why they would change",
    "offer": "",
    "proof": [{ "claim": "", "evidence": ["E2"] }],   // confirmed evidence only
    "proofGaps": [""],
    "route": "accounts | partners | places",
    "targets": [{                         // 5 to 10, exactly one with firstYes
      "name": "", "source": "https://…", "why": "", "first": "First step", "firstYes": true,
      "known": true                       // they already know the company. Half at most for accounts
    }],
    "messages": [{                        // at least 3, 120 words each at most
      "day": 4, "channel": "Email", "subject": "", "text": "",
      "to": ["Names from targets"],
      "claims": [{                        // every fact in the text. [] if there are none
        "words": "exact words from the text", "evidence": ["E2"],
        "about": "them"                   // if it is about the reader. Needs evidence for each name in "to"
      }]
    }],                                   // the only blanks allowed: [First name], [Your name]
    "hoursPerWeek": 3,
    "tasks": [{                           // days 1 to 14
      "day": 1, "what": "", "owner": "", "minutes": 20, "done": "How you can tell",
      "fix": 1,                           // the number of the fix this task does, if any
      "outreach": true,                   // on tasks that contact people
      "asks": true                        // finds out if this group pays. Needed unless a record says so
    }],
    "rule": {
      "tries": 10, "goodSign": 3,         // conversations out of that many contacts
      "ifQuiet": "What to change in the message, as a full sentence",
      "thenGroup": "households"           // the runner-up, if it was a close call. Never one from notChasing
    }
  },

  "fixes": [{                             // 5 at most, or none
    "page": "https://…",
    "step": "find | understand | trust | price | contact | buy",
    "harm": "stops | doubt",
    "seen": "What is there now, quoted", "why": "What it does to this customer",
    "after": "The exact new wording",
    "minutes": 20, "beforeOutreach": true,
    "evidence": ["E2"],                   // only if the new wording makes a promise, such as a reply time
    "done": { "url": "https://…", "has": "words that must be there", "hasNot": "words that must be gone" }
  }],
  "backlog": [{ "what": "", "why": "Why it can wait" }]
}
```
