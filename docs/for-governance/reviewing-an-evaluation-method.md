# Reviewing an evaluation method

> English version of a guide written in French first: [reviewing-an-evaluation-method.fr.md](./reviewing-an-evaluation-method.fr.md).

Every evaluation result is produced by a **version** of an evaluation method. For a predictions file, that is the platform's reference method, `oci-predictions-scoring`. A result counts, and becomes "published", only once that version has been **approved** by an evaluation reviewer. Until then it is "provisional".

You need an account in the `evaluation-reviewer` group: the "Reviews" link then appears at the top of the page. (An administrator finds the same queue on the **Admin** page, **Review queue** tile.)

## What the review decides, and what it does not

A version has three declarations: the "Threat model", the "Disclosure profile" and the "Operational envelope". The decision is about them, and they are frozen as soon as the review begins: any change needs a new version.

The **measures** ("Macro F1", accuracy, sensitivity…), the **subgroups** and the **referable threshold** are not part of the version: they are set by the evaluation task, and one version scores every predictions-file task on the platform. Checking them is part of the review, but on the task and result pages (step 2).

## 1. Find the version

Click "Reviews". The "Versions awaiting review" page has two lists:

- "Declared: review not yet begun";
- "Under review: waiting for a decision".

"Review version …" opens the method's page at that version. If you declared the version, the line says "You declared this version: another reviewer decides it." and the button becomes "View version …".

<!-- capture: the "Versions awaiting review" page with one declared version -->

## 2. What to check

**The declarations**, on the method's page:

- "Threat model": the "Adversaries" table ("Party", "Capability", "Defended"), the "Assumptions" and what is "Out of scope". A party marked "no" is not defended against: is that said plainly?
- "Disclosure profile": the "Trust anchor" (what the guarantee rests on), "Reproducible", and "Who observes what". No model developer may see the reference labels.
- "Operational envelope": "Maximum runtime", "Maximum memory", "Model constraints", "Fidelity gap".

**The measures, subgroups and thresholds**, on the task ("Evaluation", then the task) and on one result:

- "About this task": the "Classes", the "Referable threshold" for a graded task, the "Subgroups" (for example sex and age band). Do they fit the clinical question?
- "Results" and, on a result, "Per-class results" and "Results by subgroup". A group of fewer than 11 items must show "Not reported", a value too fragile to publish "Withheld".
- You can open the "Evidence summary" of every result: see [Reading an evidence summary](./reading-an-evidence-summary.md).

## 3. Decide

Under the version, "Review this version". Choose the "Decision", write the text, then "Continue". A recap shows what will be "Published with the decision:"; confirm, or "Back to edit". Nothing is recorded before you confirm.

1. **"Begin the review"** (a declared version): freezes the three declarations. The "Note (optional)" is published if you write one. A review once begun cannot be undone. Confirm with "Begin the review of version …".
2. **"Approve"** or **"Reject"** (a version under review), with a required "Rationale" of at least 10 characters, **published for everyone**: the verdict, each finding and the reasoning that makes it checkable. Never exploit code, parameter values or patient data. Confirm with "Approve version …" or "Reject version …".

The page shows "Recorded: version … is now approved." (or "rejected").

- **Approve**: the results scored with this version move from "provisional" to "published". Nobody has to submit again.
- **Reject** is final. The results already produced are withdrawn, and since the platform always scores with the latest version, **no new scored submission is accepted** until a new version is declared.
- "Withdraw" takes a version out of service; "Reject after approval" revokes an approval. Both withdraw the version's results, with a published reason.

## Why you cannot review a version you declared

Review is in pairs. Whoever registered the method, or declared the version, cannot decide on it, even as an administrator: otherwise one person could both claim and approve the same guarantees. The platform then refuses with "The platform refused this decision. Review is in pairs: …". An administrator who declares a version therefore needs another reviewer to approve it.

## "Provisional" and "published"

On the task page and on a result's page, each result is marked "provisional" or "published". A provisional result is scored and its figures are real, but the version that produced it is not approved yet: it is left out of published reports. The evidence summary says so at the top: "Provisional result" or "Published result". Approval changes no figure; it changes the status.

## A new version reopens the review

A new submission is always scored with the **latest** declared version of the method. When the method's author, or an administrator, declares a new version ("Declare a new version", then "Declare this version"), the page says "Version … is declared. It is now waiting for an evaluation reviewer." It appears under "Declared: review not yet begun", and every new result is provisional until it is approved. Results already scored keep their version and status.

That is how the exercise is run again after a rehearsal: the demo-seed reset does not touch the review; an administrator declares the next version with the same declarations, and the reviewer goes through steps 1 to 3 again.

Reviewers also publish model cards that are "Submitted for review", with "Publish" on the card's page, but never a card filed from their own account: see [Declaring a model](../for-participants/declaring-a-model.md#after-saving).
