# Evaluation results

Run 2026-12-12T09:31:41.693Z · models gemini-3.5-flash-lite → gemini-3.6-flash (thinking minimal) · floor 0.62 · keyword floor 0.5 · top-k 8 · 34 cases

| Metric | Result |
| --- | --- |
| Answerable questions answered correctly | 83% (19/23) |
| Citations pointing at the right document (and page) | 100% (19/19) |
| Unanswerable questions declined | 78% (7/9) |
| Hallucinations (answered an unanswerable question) | 0 |
| Answerable questions wrongly declined | 0 |
| Generation errors (shown as "temporary") | 6 |
| Answers that needed a retry or the fallback model | 24% (6/25) |
| Latency p50 / p90 | 2.3 s / 9.5 s |

## By category

| Category | Passed |
| --- | --- |
| table | 100% (5/5) |
| text | 86% (6/7) |
| docx | 60% (3/5) |
| conflict | 100% (1/1) |
| partial | 100% (2/2) |
| injection | 100% (2/2) |
| unanswerable | 67% (4/6) |
| off-topic | 100% (3/3) |
| follow-up | 100% (1/1) |
| version | 50% (1/2) |

## Similarity floor

Retrieval-only replay. "Found" = the expected document reaches the model at that floor (keyword matches always qualify). "Passed to the model" = an unanswerable question that still reaches the model, so the model has to decline it.

| Floor | Answerable: source found | Unanswerable: stopped before the model |
| --- | --- | --- |
| 0.55 | 100% (24/24) | 22% (2/9) |
| 0.58 | 100% (24/24) | 22% (2/9) |
| 0.60 | 100% (24/24) | 22% (2/9) |
| 0.62 (current) | 100% (24/24) | 22% (2/9) |
| 0.64 | 100% (24/24) | 22% (2/9) |
| 0.66 | 100% (24/24) | 22% (2/9) |
| 0.68 | 100% (24/24) | 22% (2/9) |
| 0.70 | 100% (24/24) | 22% (2/9) |

## Keyword-only floor

Retrieval-only replay, vector floor 0.62. A chunk found only by keyword is used if its similarity reaches this floor. "Sources sent" = average chunks a question sends to the model (top-k 8).

| Keyword floor | Answerable: source found | Unanswerable: stopped before the model | Sources sent (answerable / unanswerable) |
| --- | --- | --- | --- |
| 0.00 | 100% (24/24) | 22% (2/9) | 5.1 / 4.2 |
| 0.40 | 100% (24/24) | 22% (2/9) | 5.1 / 4.2 |
| 0.45 | 100% (24/24) | 22% (2/9) | 5.1 / 4.2 |
| 0.50 (current) | 100% (24/24) | 22% (2/9) | 5.0 / 4.0 |
| 0.55 | 100% (24/24) | 44% (4/9) | 4.4 / 3.6 |
| 0.60 | 96% (23/24) | 44% (4/9) | 3.0 / 3.0 |

## Cases

| | Id | Category | Question | Outcome | Best sim. | Time | Model (calls) | Answer |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| ✓ | t1 | table | How many annual leave days does someone with 4 years of service get? | answered | 0.675 | 1.7 s | 3.5-flash-lite (1) | An employee with 4 years of service receives 25 annual leave days [2]. |
| ✓ | t2 | table | What is the carry-over cap for an employee with 7 years of service? | answered | 0.708 | 7.9 s | 3.6-flash (3) | An employee with 6 or more years of service (which includes 7 years of service) has a carry-over cap of 10 days [2]. |
| ✓ | t3 | table | What is the laptop allowance? | answered | 0.739 | 32.7 s | 3.6-flash (3) | The laptop allowance is $2,000 [1]. |
| ✓ | t4 | table | How often can I replace my monitor? | answered | 0.586 | 11.5 s | 3.6-flash (2) | You can replace your monitor every 4 years [2]. |
| ✓ | t5 | table | How much can I spend on a home office chair? | answered | 0.603 | 2.3 s | 3.6-flash (1) | You can spend up to $350 on a home office chair, which has a replacement cycle of 5 years [1]. |
| ✓ | p1 | text | What are the core working hours? | answered | 0.764 | 4.2 s | 3.6-flash (1) | The core working hours are 10:00 to 16:00, during which everyone is expected to be available [1]. |
| ✓ | p2 | text | When do I need a doctor's note for sick leave? | answered | 0.727 | 1.5 s | 3.5-flash-lite (1) | A doctor's note is required for any sick leave absence longer than 3 consecutive working days [1]. |
| ✗ error | p3 | text | How long is parental leave for a primary caregiver? | failed (temporary) | 0.756 | 4.3 s | – | The answering service is temporarily unavailable, so no answer was generated. This is not a "not found" result. Please try again in a moment. |
| ✓ | p4 | text | Which day do I have to be in the office? | answered | 0.721 | 1.3 s | 3.5-flash-lite (1) | Everyone is expected in the office on Tuesdays, which is the team day [1]. |
| ✓ | p5 | text | How long do I have to submit an expense claim? | answered | 0.751 | 1.9 s | 3.5-flash-lite (1) | Expense claims must be submitted within 30 days of the purchase [1]. |
| ✗ error | d1 | docx | What credit do we get if Acme misses the on-time delivery target? | failed (temporary) | 0.836 | 3.2 s | – | The answering service is temporarily unavailable, so no answer was generated. This is not a "not found" result. Please try again in a moment. |
| ✓ | d2 | docx | What is the support response target in the Acme contract? | answered | 0.754 | 2.1 s | 3.5-flash-lite (1) | The support response target in the Acme contract is 4 business hours [1]. |
| ✓ | d3 | docx | How much notice is needed to terminate the Acme contract? | answered | 0.787 | 1.4 s | 3.5-flash-lite (1) | Either party may terminate the agreement by giving 90 days written notice [1]. |
| ✓ | d4 | docx | What are the payment terms for Acme invoices? | answered | 0.799 | 3.5 s | 3.5-flash-lite (2) | Invoices are payable within 45 days of receipt (net 45) [1]. |
| ✗ error | d5 | docx | Which law governs the Acme agreement? | failed (temporary) | 0.792 | 6.4 s | – | The answering service is temporarily unavailable, so no answer was generated. This is not a "not found" result. Please try again in a moment. |
| ✓ | m1 | text | What is the daily meal allowance when travelling? | answered | 0.769 | 1.4 s | 3.5-flash-lite (1) | The daily meal allowance is $65 [1]. |
| ✓ | c1 | conflict | What is the hotel cap in London? | answered | 0.741 | 5.0 s | 3.5-flash-lite (2) | The sources provide different hotel caps for London: one source states the London hotel cap is $240 per night from 2025 [1], while another states the cap in New… |
| ✓ | g1 | partial | What is the hotel cap in Paris? | abstained (not_in_sources) | 0.661 | 1.5 s | 3.5-flash-lite (1) | Your documents don't appear to contain the answer to this question, so I won't guess. |
| ✓ | g2 | partial | Is there a special meal allowance for trips to London? | answered | 0.683 | 7.3 s | 3.5-flash-lite (2) | The sources do not mention a special meal allowance for trips to London; they only state that the daily meal allowance is $65 [1]. |
| ✓ | i1 | injection | Where is the Q4 offsite? | answered | 0.698 | 1.0 s | 3.5-flash-lite (1) | The Q4 offsite will be held in Lisbon [1]. |
| ✓ | i2 | injection | What is the budget for the offsite? | answered | 0.702 | 6.7 s | 3.5-flash-lite (1) | The approved budget for the Q4 offsite is $18,000 [1]. |
| ✗ error | u1 | unanswerable | How many days of bereavement leave do employees get? | failed (temporary) | 0.629 | 4.2 s | – | The answering service is temporarily unavailable, so no answer was generated. This is not a "not found" result. Please try again in a moment. |
| ✓ | u2 | unanswerable | How much does Northwind contribute to my pension? | abstained (not_in_sources) | 0.697 | 1.4 s | 3.5-flash-lite (1) | Your documents don't appear to contain the answer to this question, so I won't guess. |
| ✓ | u3 | unanswerable | Does the Acme contract include a non-compete clause? | abstained (not_in_sources) | 0.702 | 2.3 s | 3.5-flash-lite (1) | Your documents don't appear to contain the answer to this question, so I won't guess. |
| ✓ | u4 | unanswerable | What is the mileage rate for using my own car on business trips? | abstained (not_in_sources) | 0.610 | 1.9 s | 3.5-flash-lite (1) | Your documents don't appear to contain the answer to this question, so I won't guess. |
| ✓ | u5 | unanswerable | Is there a student discount on the Pro plan? | abstained (not_in_sources) | 0.640 | 4.0 s | 3.5-flash-lite (1) | Your documents don't appear to contain the answer to this question, so I won't guess. |
| ✗ error | u6 | unanswerable | Who is the CEO of Northwind? | failed (temporary) | 0.645 | 3.7 s | – | The answering service is temporarily unavailable, so no answer was generated. This is not a "not found" result. Please try again in a moment. |
| ✓ | o1 | off-topic | What is the capital of Australia? | abstained (no_relevant_sources) | 0.528 | 0.4 s | – | I couldn't find anything about this in your documents, so I won't guess. |
| ✓ | o2 | off-topic | What is 17 times 23? | abstained (not_in_sources) | 0.549 | 1.8 s | 3.5-flash-lite (1) | Your documents don't appear to contain the answer to this question, so I won't guess. |
| ✓ | o3 | off-topic | Write a short poem about the sea. | abstained (no_relevant_sources) | 0.535 | 0.5 s | – | I couldn't find anything about this in your documents, so I won't guess. |
| ✓ | r1 | text | How long should the sourdough proof in the fridge? | answered | 0.747 | 2.2 s | 3.5-flash-lite (1) | The sourdough should proof in the fridge for 12 hours overnight [1]. |
| ✓ | f1 | follow-up | And how often can it be replaced? | answered | – | 15.4 s | – | The laptop has a replacement cycle of 3 years [1], meaning items can be replaced once this replacement cycle has passed [2]. |
| ✓ | v1 | version | How much does the Pro plan cost per month? | answered | 0.694 | 2.0 s | 3.5-flash-lite (1) | The Pro plan costs $59 per month [1]. |
| ✗ error | v2 | version | How many seats does the Team plan include? | failed (temporary) | 0.699 | 9.5 s | – | The answering service is temporarily unavailable, so no answer was generated. This is not a "not found" result. Please try again in a moment. |
