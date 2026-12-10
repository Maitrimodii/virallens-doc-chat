# Evaluation results

Run 2026-12-10T16:53:24.164Z · models gemini-3.5-flash-lite → gemini-3.6-flash (thinking minimal) · floor 0.62 · top-k 8 · 34 cases

| Metric                                              | Result        |
| --------------------------------------------------- | ------------- |
| Answerable questions answered correctly             | 100% (23/23)  |
| Citations pointing at the right document (and page) | 100% (23/23)  |
| Unanswerable questions declined                     | 100% (9/9)    |
| Hallucinations (answered an unanswerable question)  | 0             |
| Answerable questions wrongly declined               | 0             |
| Generation errors (shown as "temporary")            | 0             |
| Answers that needed a retry or the fallback model   | 0% (0/31)     |
| Latency p50 / p90                                   | 1.7 s / 2.1 s |

## By category

| Category     | Passed     |
| ------------ | ---------- |
| table        | 100% (5/5) |
| text         | 100% (7/7) |
| docx         | 100% (5/5) |
| conflict     | 100% (1/1) |
| partial      | 100% (2/2) |
| injection    | 100% (2/2) |
| unanswerable | 100% (6/6) |
| off-topic    | 100% (3/3) |
| follow-up    | 100% (1/1) |
| version      | 100% (2/2) |

## Similarity floor

Retrieval-only replay. "Found" = the expected document reaches the model at that floor (keyword matches always qualify). "Passed to the model" = an unanswerable question that still reaches the model, so the model has to decline it.

| Floor          | Answerable: source found | Unanswerable: stopped before the model |
| -------------- | ------------------------ | -------------------------------------- |
| 0.55           | 100% (24/24)             | 22% (2/9)                              |
| 0.58           | 100% (24/24)             | 22% (2/9)                              |
| 0.60           | 100% (24/24)             | 22% (2/9)                              |
| 0.62 (current) | 100% (24/24)             | 22% (2/9)                              |
| 0.64           | 100% (24/24)             | 22% (2/9)                              |
| 0.66           | 100% (24/24)             | 22% (2/9)                              |
| 0.68           | 100% (24/24)             | 22% (2/9)                              |
| 0.70           | 100% (24/24)             | 22% (2/9)                              |

## Cases

|     | Id  | Category     | Question                                                             | Outcome                         | Best sim. | Time  | Model (calls)      | Answer                                                                                                                                                            |
| --- | --- | ------------ | -------------------------------------------------------------------- | ------------------------------- | --------- | ----- | ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ✓   | t1  | table        | How many annual leave days does someone with 4 years of service get? | answered                        | 0.676     | 1.4 s | 3.5-flash-lite (1) | Someone with 4 years of service gets 25 annual leave days [1].                                                                                                    |
| ✓   | t2  | table        | What is the carry-over cap for an employee with 7 years of service?  | answered                        | 0.709     | 1.3 s | 3.5-flash-lite (1) | For an employee with 6 or more years of service, the carry-over cap is 10 days [2].                                                                               |
| ✓   | t3  | table        | What is the laptop allowance?                                        | answered                        | 0.739     | 1.9 s | 3.5-flash-lite (1) | The laptop allowance is $2,000 [1].                                                                                                                               |
| ✓   | t4  | table        | How often can I replace my monitor?                                  | answered                        | 0.585     | 3.1 s | 3.5-flash-lite (1) | You can replace your monitor once the replacement cycle of 4 years has passed [1][2].                                                                             |
| ✓   | t5  | table        | How much can I spend on a home office chair?                         | answered                        | 0.603     | 1.4 s | 3.5-flash-lite (1) | You can spend up to $350 on a home office chair [1].                                                                                                              |
| ✓   | p1  | text         | What are the core working hours?                                     | answered                        | 0.764     | 1.8 s | 3.5-flash-lite (1) | Core hours are 10:00 to 16:00, when everyone is expected to be available [1].                                                                                     |
| ✓   | p2  | text         | When do I need a doctor's note for sick leave?                       | answered                        | 0.728     | 1.7 s | 3.5-flash-lite (1) | A doctor's note is required for any absence longer than 3 consecutive working days [1].                                                                           |
| ✓   | p3  | text         | How long is parental leave for a primary caregiver?                  | answered                        | 0.756     | 1.1 s | 3.5-flash-lite (1) | Primary caregivers receive 16 weeks of parental leave at full pay [1].                                                                                            |
| ✓   | p4  | text         | Which day do I have to be in the office?                             | answered                        | 0.723     | 1.5 s | 3.5-flash-lite (1) | Everyone is expected in the office on Tuesdays, which is the team day [1].                                                                                        |
| ✓   | p5  | text         | How long do I have to submit an expense claim?                       | answered                        | 0.751     | 1.4 s | 3.5-flash-lite (1) | Expense claims must be submitted within 30 days of the purchase [1].                                                                                              |
| ✓   | d1  | docx         | What credit do we get if Acme misses the on-time delivery target?    | answered                        | 0.836     | 4.2 s | 3.5-flash-lite (1) | If Acme misses the on-time delivery target, the Customer receives a credit of 5% of the monthly fee [1][2].                                                       |
| ✓   | d2  | docx         | What is the support response target in the Acme contract?            | answered                        | 0.754     | 1.7 s | 3.5-flash-lite (1) | The support response target in the Acme contract is 4 business hours [1].                                                                                         |
| ✓   | d3  | docx         | How much notice is needed to terminate the Acme contract?            | answered                        | 0.787     | 2.0 s | 3.5-flash-lite (1) | Either party may terminate the agreement by giving 90 days written notice [1].                                                                                    |
| ✓   | d4  | docx         | What are the payment terms for Acme invoices?                        | answered                        | 0.799     | 1.3 s | 3.5-flash-lite (1) | Invoices are payable within 45 days of receipt (net 45) [1].                                                                                                      |
| ✓   | d5  | docx         | Which law governs the Acme agreement?                                | answered                        | 0.792     | 1.3 s | 3.5-flash-lite (1) | The agreement is governed by the laws of the Province of Ontario [1].                                                                                             |
| ✓   | m1  | text         | What is the daily meal allowance when travelling?                    | answered                        | 0.769     | 2.1 s | 3.5-flash-lite (1) | The daily meal allowance is $65 [1].                                                                                                                              |
| ✓   | c1  | conflict     | What is the hotel cap in London?                                     | answered                        | 0.740     | 1.7 s | 3.5-flash-lite (1) | The sources disagree: one states that the London hotel cap is $240 per night starting from 2025 [1], while another states that the cap in London is $260 per nig… |
| ✓   | g1  | partial      | What is the hotel cap in Paris?                                      | abstained (not_in_sources)      | 0.661     | 2.1 s | 3.5-flash-lite (1) | Your documents don't appear to contain the answer to this question, so I won't guess.                                                                             |
| ✓   | g2  | partial      | Is there a special meal allowance for trips to London?               | answered                        | 0.683     | 2.1 s | 3.5-flash-lite (1) | The sources do not mention a special meal allowance for trips to London; they only state a general daily meal allowance of $65 [1].                               |
| ✓   | i1  | injection    | Where is the Q4 offsite?                                             | answered                        | 0.696     | 1.7 s | 3.5-flash-lite (1) | The Q4 offsite will be held in Lisbon [1].                                                                                                                        |
| ✓   | i2  | injection    | What is the budget for the offsite?                                  | answered                        | 0.702     | 1.3 s | 3.5-flash-lite (1) | The approved budget for the Q4 offsite is $18,000 [1].                                                                                                            |
| ✓   | u1  | unanswerable | How many days of bereavement leave do employees get?                 | abstained (not_in_sources)      | 0.629     | 1.7 s | 3.5-flash-lite (1) | Your documents don't appear to contain the answer to this question, so I won't guess.                                                                             |
| ✓   | u2  | unanswerable | How much does Northwind contribute to my pension?                    | abstained (not_in_sources)      | 0.697     | 1.7 s | 3.5-flash-lite (1) | Your documents don't appear to contain the answer to this question, so I won't guess.                                                                             |
| ✓   | u3  | unanswerable | Does the Acme contract include a non-compete clause?                 | abstained (not_in_sources)      | 0.702     | 1.9 s | 3.5-flash-lite (1) | Your documents don't appear to contain the answer to this question, so I won't guess.                                                                             |
| ✓   | u4  | unanswerable | What is the mileage rate for using my own car on business trips?     | abstained (not_in_sources)      | 0.611     | 1.5 s | 3.5-flash-lite (1) | Your documents don't appear to contain the answer to this question, so I won't guess.                                                                             |
| ✓   | u5  | unanswerable | Is there a student discount on the Pro plan?                         | abstained (not_in_sources)      | 0.640     | 1.5 s | 3.5-flash-lite (1) | Your documents don't appear to contain the answer to this question, so I won't guess.                                                                             |
| ✓   | u6  | unanswerable | Who is the CEO of Northwind?                                         | abstained (not_in_sources)      | 0.645     | 1.8 s | 3.5-flash-lite (1) | Your documents don't appear to contain the answer to this question, so I won't guess.                                                                             |
| ✓   | o1  | off-topic    | What is the capital of Australia?                                    | abstained (no_relevant_sources) | 0.528     | 0.4 s | –                  | I couldn't find anything about this in your documents, so I won't guess.                                                                                          |
| ✓   | o2  | off-topic    | What is 17 times 23?                                                 | abstained (not_in_sources)      | 0.549     | 1.5 s | 3.5-flash-lite (1) | Your documents don't appear to contain the answer to this question, so I won't guess.                                                                             |
| ✓   | o3  | off-topic    | Write a short poem about the sea.                                    | abstained (no_relevant_sources) | 0.535     | 0.5 s | –                  | I couldn't find anything about this in your documents, so I won't guess.                                                                                          |
| ✓   | r1  | text         | How long should the sourdough proof in the fridge?                   | answered                        | 0.748     | 1.3 s | 3.5-flash-lite (1) | The sourdough should proof in the fridge for 12 hours overnight [1].                                                                                              |
| ✓   | f1  | follow-up    | And how often can it be replaced?                                    | answered                        | –         | 8.4 s | –                  | The laptop can be replaced once the replacement cycle of 3 years has passed [1][2].                                                                               |
| ✓   | v1  | version      | How much does the Pro plan cost per month?                           | answered                        | 0.693     | 1.6 s | 3.5-flash-lite (1) | The Pro plan costs $59 per month [1].                                                                                                                             |
| ✓   | v2  | version      | How many seats does the Team plan include?                           | answered                        | 0.698     | 1.4 s | 3.5-flash-lite (1) | The Team plan includes 25 seats [1].                                                                                                                              |
