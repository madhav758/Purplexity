# Count usage in credits, not questions

Purplexity pays for every model and search call, and sells access through Free and Pro plans. We count usage in credits, which depend on the model and tools a question used, and show users a simple "usage left" bar. Counting questions would be easier to explain, but the cost of a question varies widely by model and number of tool uses, so a flat count could lose money on heavy questions or force a low limit on everyone.

## Considered options

- **Questions per period**: simplest to explain, but one allowance cannot fit both cheap and expensive questions.
- **Pay as you go**: matches cost exactly, but makes people hesitate before each question.

## Consequences

- The cost of every question must be recorded before prices and allowances can be set.
- Once people pay, changing what a credit buys changes what they bought, so credit rates need care.
- Failed answers cost no credits. Answers a user stops cost only what was used.
