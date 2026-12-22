# aiCRO

**Find the right customer before you fix the website.**

Give aiCRO any company's web address. It answers three questions, in this order:

1. **Who should this company go after?** It compares three to six groups of customers, picks one, and names who to stop chasing.
2. **How will they win them?** It writes the offer, a list of people or companies to start with, the messages, and two weeks of tasks.
3. **What on the website gets in the way?** It lists five fixes at most, and only ones that this customer would run into.

You get one short brief that opens in any browser.

[Read the example brief](https://ckluis.github.io/aiCRO/demo/brief/brief.html) · [See the project page](https://ckluis.github.io/aiCRO/)

The example company, Marigold Home Cleaning, is fictional.

## Run it

You need [Claude Code](https://claude.com/claude-code) and Node 20 or later. Add aiCRO once, inside Claude Code:

```
/plugin marketplace add ckluis/aiCRO
/plugin install aicro@aicro
```

Then give it a company:

```
/aicro:brief https://example.com
```

The brief is saved in `companies/<name>/brief.html`, inside the folder you are working in.

To run it from a copy of this repository instead, start Claude Code with `claude --plugin-dir .`

## It works without company data

Most companies cannot hand over their jobs and margins. aiCRO starts from what anyone can see: reviews, past work, job posts, forums, prices and competitors.

Every brief says how sure it is:

| It says | It means |
| --- | --- |
| A guess to test | Too little proof that this group buys. The two-week plan is the test |
| Backed by public evidence | At least two different customers from this group were seen buying |
| Backed by company records | The company's own sales show that this group buys and is worth it |

It also lists the questions that could change the answer. If you get answers later, run it again and add them.

## How it avoids confident nonsense

The model gathers evidence and writes. Ordinary code decides what is allowed:

- A score without proof cannot go above 1 out of 3. Only company records can show that a group is worth the most.
- A partnership or demo does not count as a sale, and one review copied to three sites counts once.
- If the company says a group pays poorly, that group cannot win, however many reviews it wrote.
- A script opens each public source and looks for the quoted words.
- Tasks must fit the hours available. Fixes that matter to outreach must come before it.
- Messages with blanks, stock phrases or facts without proof are rejected.
- A second Claude, which did not write the brief, tries to knock down the choice and every claim. Whatever does not hold is fixed or cut, and the brief shows the case against its own choice.
- A brief that does not pass is not built.

## After two weeks

Tell Claude how many people were contacted, how many conversations followed and how many were won. aiCRO checks which fixes are live and applies the rule the brief set in advance: carry on, change the message, or move to the next group.

## What is in here

```
skills/brief/     the process, the method, the checks and the brief's design
demo/brief/       the example: brief.json and the page built from it
index.html        the project page, built from assets/ and the example
process/          the longer package from version 1 (see below)
companies/        your work. Git ignores it, so client details stay on your machine
```

```
node skills/brief/scripts/test.mjs            # test the brief's rules
node process/templates/tests/run.mjs          # test the longer package's tools
node process/templates/build-landing.mjs      # rebuild index.html after a change
```

## The longer package

Version 1 made a consulting book, a 90-day plan, sales kits and a rebuilt website for each company. It is still here, but it is no longer where to start. Use it once outreach has shown that the chosen customer group is right. See [process/workflows/RUN.md](process/workflows/RUN.md), or open [its example](demo/open-me.html).

## License

[MIT](LICENSE) © 2026 Chris Kluis. The Archivo typeface is under the [SIL Open Font License](assets/fonts/archivo-LICENSE.txt).
