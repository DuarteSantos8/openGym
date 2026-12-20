# Gap-closure evidence score

Internal scope only. Four equally weighted gates per category, in column order. Each digit is one gate: 1 means direct evidence; 0 means failed, partial, external or untested. Multiply the number of ones by weight/4. No recommendations scored. This measures verification as well as fixes; a zero becoming one can mean a newly exercised existing flow. No exclusion for optional Cloud payments. This is not a percentage of every original protocol item or legal assurance.

| Category | Weight | Gates in order | Before → candidate | Points |
|---|---:|---|---|---:|
| Core product | 15 | guest set logged; checked after reload; first-workout lifecycle; hosted recovery | 1100 → 1110 | 7.5 → 11.25 |
| Security | 15 | API session/ownership tests; scoped MCP tests; clean development audits; deployed isolation | 1100 → 1110 | 7.5 → 11.25 |
| Privacy/legal | 12 | no external requests in guest sample; synthetic Cloud deletion/refusal; approved notices; provider consent trace | 1000 → 1100 | 3 → 6 |
| Backend/API | 10 | API suite; MCP suite; Cloud reconnect; hosted outage exercise | 1100 → 1110 | 5 → 7.5 |
| Database | 10 | migration file contracts; deployed RLS roles; effective grants; restore drill | 0000 → 1000 | 0 → 2.5 |
| Frontend | 10 | sample reflow; usable mobile set entry; readable desktop Progress; physical touch | 1100 → 1110 | 5 → 7.5 |
| Regression | 8 | full unit suite; Safari syntax; three-engine selected flows; exact PR CI | 1100 → 1110 | 4 → 6 |
| Accessibility | 5 | axe sample; keyboard log; keyboard dialog return; human AT | 1100 → 1110 | 2.5 → 3.75 |
| Performance | 5 | bundle budget; lab CLS; lab LCP; field INP | 1100 → 1100 | 2.5 → 2.5 |
| Operations | 5 | public transport/health; preview indexing contracts; deployed SHA match; rollback exercise | 1000 → 1100 | 1.25 → 2.5 |
| Fitness/AI/camera | 3 | legacy volume; fractional progression and formula fallback; real model safety; real camera validation | 0000 → 1100 | 0 → 1.5 |
| Documentation/support | 2 | capability manifest check; complete technical review of 20 controls; verified support; approved terms | 1000 → 1100 | 0.5 → 1 |
| **Total** | **100** | [Tests](TEST_MATRIX.md), [baseline](BASELINE_REPORT.md), [browser](ACCESSIBILITY_AUDIT.md), [performance](PERFORMANCE_REPORT.md), [legal](LEGAL_COMPLIANCE.md) | **+24.5** | **38.75 → 63.25** |

Below 95. Even a perfect local run cannot satisfy the hosted, physical, legal, backup and owner gates. See [risk register](RISK_REGISTER.md). Unverified P0 absence is not proof of safety.
