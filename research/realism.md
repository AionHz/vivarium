# Real-world calibration notes (US, small-town baseline)

Numbers below are population-level anchors, not prescriptions for a 250-person town. “Unverified” means no defensible general estimate was found; do not treat it as calibrated data. Quotes are short source excerpts.

## 1. Time use

ATUS 2024 civilian population averages (hours per person per calendar day; weekday / weekend+holiday): sleep 8.80 / 9.59; eating/drinking 1.18 / 1.36; household activities 1.87 / 2.35 (housework subset 0.56 / 0.77); childcare household 0.38 / 0.37; socializing/communicating 0.44 / 0.94; TV 2.36 / 3.16; sports/exercise/recreation 0.30 / 0.33. Paid work, all civilians 4.37 / 1.22; employed full-time workers average 8.44 hours on weekdays worked and 5.77 on weekend/holiday days worked. Commuting: 0.?? — use commute-time data rather than infer from activity categories (not separately reported in the cited table).

Source: [BLS ATUS 2024 Table 2](https://www.bls.gov/news.release/pdf/atus.pdf#page=10), quote: “averages per day on weekdays and weekends, 2024 annual averages.” Sleep quote: “Sleeping² | 8.80 | 9.59”; social quote: “Socializing and communicating | 0.44 | 0.94.” Work-on-days-worked source: [BLS 2024 results](https://www.bls.gov/news.release/archives/atus_06262025.htm), quote: “averaged 8.4 hours of work on weekdays they worked.”

## 2. Typical schedules

- Shift pattern: 2024–25 wage/salary workers, 85.2% regular daytime; 5.3% evenings, 3.4% nights, 1.9% rotating, 2.1% irregular, 1.0% split, 1.1% other. Source: [BLS Table 7](https://www.bls.gov/news.release/flex2.t07.htm), quote: “Percent working a regular daytime schedule.”
- Remote-capable workers, 2025: 52% hybrid, 27% exclusively remote, 21% on-site (Gallup February 2025). This is only the remote-capable subset, not the whole workforce. Source: [Gallup work location indicator](https://www.gallup.com/401384/indicator-hybrid-remote.aspx), quote: “2/1/25 | 27 | 52 | 21.”
- School start/end: varies by district, grade, and state; no national typical start/end pair established here. Morning school anchor sometimes used for simulation: (unverified). Common work shift clock-time distribution: (unverified; BLS source above gives schedule categories, not start/end times).

## 3. Demographics and work

- 2020–24 ACS national household anchors: average household size 2.53; married-couple households 46.9%; householders living alone total 28.8% (13.1% male + 15.7% female). Source: [Census ACS 2020–24 comparison profile](https://www2.census.gov/about/training-workshops/2026/2026-03-11-using-acs-estimates-margins-of-error-presentation.pdf#page=29), quote: “Average household size | 2.53.”
- Population age shares requested (0–4, 5–17, 18–24, 25–44, 45–64, 65+): use ACS S0101 for the selected county/place; no single “small-town” distribution is sound. National exact bins not transcribed here (unverified).
- Employment rate is strongly age- and place-dependent; set from the chosen county's ACS DP03. No town-specific anchor supplied (unverified).
- Job mix: use a town's ACS/CBP industry counts where possible. Retail, healthcare/social assistance, education, accommodation/food, manufacturing, construction/trades, and public administration are plausible categories but no universal small-town percentages (unverified).

## 4. Social

- Dunbar-style nested network sizes: intimate ~1.5, close ~5, best ~15, good ~50, broader personal network ~150. Treat as approximate network layers, not a hard cap. Source: [Dunbar review](https://nyaspubs.onlinelibrary.wiley.com/doi/full/10.1111/nyas.15309), quote: “layers at 1.5 … 5 … 15 … 50 … 150.”
- US close friends: 12% reported none in the 2021 American Perspectives Survey; 36% reported 4–9 and 13% reported 10+. This survey does not justify a precise mean. Source: [Survey Center of American Life](https://www.americansurveycenter.org/research/the-state-of-american-friendship-change-challenges-and-loss/), quote: “13 percent of Americans say they have 10 or more close friends.”
- Couples meeting online: about 39% of heterosexual couples in a nationally representative 2017 survey (historical, not 2026). Source: [Stanford report](https://news.stanford.edu/stories/2019/08/online-dating-popular-way-u-s-couples-meet), quote: “about 39 percent … reported meeting their partner online.”
- Average first-date-to-relationship time: (unverified). Homophily by age/education: broad assortative mating is documented, but a single universally applicable numerical coefficient for a town sim is (unverified).
- Loneliness: 2024 CDC Household Pulse analysis exists; prevalence depends on frequency threshold and subgroup. Simulator probability (unverified; do not conflate occasional loneliness with frequent loneliness). Source: [2024 HPS analysis](https://pmc.ncbi.nlm.nih.gov/articles/PMC13815036/), quote: “secondary analysis … Phase 4.2 of the CDC Household Pulse Survey.”
- Neighbours: physical proximity predicts who becomes acquainted (Festinger, Schachter & Back 1950, Westgate housing study). The sim gives awake people at home a brief run-in with a building-mate (6% per 10 min) or street neighbour (3%), mostly people they already know; strangers only rarely trade names. Rates are programmed so seeded neighbour ties hold steady over 3 weeks (house streets ~46% acquainted, flats ~3% of the building) rather than taken from a survey (unverified).

## 5. Personality

- Big Five: five continuous dimensions—extraversion, agreeableness, conscientiousness, neuroticism, openness. There is no universal raw-score mean/SD across instruments, so simulate standardized z-scores (mean 0, SD 1) as a modeling convention, not a population finding. Source: [APA Dictionary](https://dictionary.apa.org/big-five-personality-model), quote: “dimensions are usually labeled extraversion, neuroticism, agreeableness, conscientiousness, and openness.”
- Extraversion is conceptually outward orientation toward people/things; it is associated with sociability but no universal “times per week” effect size is supplied here. Source: [APA Dictionary: extraversion](https://dictionary.apa.org/extraversion), quote: “orientation … toward the outer world of people and things.”
- Neuroticism/stress reactivity, openness/novelty adoption, conscientiousness/punctuality: plausible trait-behavior links, but simulator-ready effect sizes vary by measure/context (unverified). Do not assign deterministic behaviors from a trait.

## 6. Innovation diffusion

- Rogers' conventional adopter shares: innovators 2.5%, early adopters 13.5%, early majority 34%, late majority 34%, laggards 16%. They are idealized categories, not a guaranteed empirical distribution for every innovation. Source: [Rogers categories summary in peer-reviewed paper](https://pmc.ncbi.nlm.nih.gov/articles/PMC3772073/), quote: “innovators (2.5%), early adopters (13.5%), early majority (34%), late majority (34%), and laggards (16%).”
- Bass model, time measured in years: p (external/innovation) 0.01–0.03; q (imitation) 0.3–0.5. Calibrate per product/community; do not apply those annual values directly to daily ticks. Source: [Bass model paper](https://onlinelibrary.wiley.com/doi/full/10.1002/asmb.70124), quote: “typical ranges are p∈(0.01,0.03) and q∈(0.3,0.5).”

## 7. Needs, emotion, contagion

- Maslow: commonly represented as physiological, safety, love/belonging, esteem, self-actualization; the strict fixed hierarchy has limited empirical support. Source: [Simply Psychology overview](https://www.simplypsychology.org/maslow.html), quote: “physiological, safety, love and belonging, esteem, and self-actualization.”
- Sims-like need decay/replenishment rates: no human research provides universal per-hour game-meter decay constants (unverified). Pick game parameters and label them as tuning values.
- Hedonic adaptation half-life: no general half-life applies across events/persons (unverified).
- Fowler & Christakis: observational network analysis reported a friend becoming happy associated with about 15% higher odds/probability of happiness in the focal person, with effects varying by network distance and geography. Source: [BMJ paper](https://www.bmj.com/content/337/bmj.a2338), quote: “a friend becoming happy was associated with a 25% increased probability of the ego being happy.” (That 25% refers to geographic/social conditions specified in the paper, not a universal contagion coefficient.)
- Crowd panic and rumor-spread rates: no stable universal rate; event, network, trust, and exposure drive outcomes (unverified). Avoid single “panic speed” constants.

### How these mechanisms are implemented

Evidence guides the direction of each effect. Learning rates, thresholds, conversation budgets, visit durations, group sizes and employment probabilities are simulation estimates. The audit includes travel with the destination activity, and its time-use categories are approximations. A model loneliness threshold is not a clinical or survey measure.

- [Taquet et al. (2016)](https://pmc.ncbi.nlm.nih.gov/articles/PMC5024602/) found that people in low mood preferred activities that “tended to subsequently boost their mood.” Each person learns signed changes in mood during stays and walks, plus how conversations with each companion felt. An association can include other things that happened at the time. Run `node --experimental-strip-types scripts/mood-flip.ts` to replay individual free choices with identical draws in two moods. The share of choices that change (about 20%) is a programmed sensitivity, not a finding: it follows from the `max(0, −mood) × 1.2` weight in `src/sim/experience.ts`, so report it alongside that coefficient.
- [Hawkley & Cacioppo (2010)](https://pubmed.ncbi.nlm.nih.gov/20652462/) describe “implicit hypervigilance for social threat.” Actual conversations relieve unmet belonging in proportion to familiarity and affection. Rejection hurts more when belonging is low.
- [Saramäki et al. (2014)](https://pmc.ncbi.nlm.nih.gov/articles/PMC3903242/) found that people concentrate communication on “a small number of individuals.” A person has time for one conversation per room tick. Unmaintained non-family friendships fade. [Kossinets & Watts (2009)](https://www.journals.uchicago.edu/doi/abs/10.1086/599247) found that tie formation was “heavily biased by triadic closure and focal closure.” Introductions count first conversations through a shared outing, and reunions count accepted repeat trios.
- [BLS JOLTS (August 2025)](https://www.bls.gov/news.release/archives/jolts_09302025.htm) defines quits as “voluntary separations initiated by the employee.” Quits open replacement positions, employers may expand, and layoffs remove positions. [Rajkumar et al. (2022)](https://pubmed.ncbi.nlm.nih.gov/36107999/) report an “inverted U-shaped relationship between tie strength and job transmission” on LinkedIn. The town approximates this with job leads from acquaintances at employers with vacancies. Searches appear under work-related activity in the app and separately from paid work in the audit.
- [Lally et al. (2010)](https://doi.org/10.1002/ejsp.674) found that with repetition in a consistent context, “automaticity increases following an asymptotic curve.” Repeated workouts at a familiar time build a cue with diminishing returns. Routine errands accumulate independently of holiday gifts. The fitness app can encourage exercise and has no direct effect on infection risk.

The scenario script reports paired differences across seeds with two-sided Student t intervals and an extra-draw placebo. Worker and household mood are endpoints for the same people in all three branches. Diner visits are paid visits since the fork. These exploratory intervals describe simulation variation across seeds and do not adjust for multiple comparisons.

- Flu: CDC estimates 3–11% of Americans get symptomatic flu each season; household secondary attack rates run about 10–20%. The sim introduces about one case a day from outside and tunes transmission so a 45-day run infects about 6% with a ~1% peak, rather than the 98%-in-10-days burst the untuned model gave (calibrated, not fitted).
- Venues have a hard cap: people heading to a full place pick another, so crowds stay near capacity (was 2.5–4× before).
- Income floors: pension $68/day (about the 2026 average Social Security retired-worker benefit of ~$2,070/month), carer aid $33/day where no other adult earns, disability $45/day for a lone adult not seeking work (last two unverified, rough).

## 8. December

- At latitude 40°N around the December solstice, daylight is about 9h 20m (roughly sunrise 7:20, sunset 4:40 local solar/standard time; longitude/time zone shift clock readings). Source: [timeanddate sunrise/sunset calculator](https://www.timeanddate.com/sun/usa/new-york?month=12), quote: “December 21 … Daylight … 9 hours, 15 minutes.” New York is near 41°N; use local coordinates for exact times.
- Shopping peak days, Christmas church attendance, and holiday travel share: highly dependent on year, definition, and region; robust current numeric anchors not verified here.
- Seasonal affective disorder: estimates vary by latitude and diagnostic definition; no single US prevalence number used here (unverified).

- **Extended family (v4).** About half of older households (all 55+) get one to three grown children elsewhere in town, plus their spouses (in-laws) and the grandchildren. The grown children of one set of parents are siblings to each other. Compton & Pollak (2015, *Journal of Urban Economics*) report that the median US adult lives about 18 miles from their mother. That figure is from memory and not re-checked here. The in-town share is a programmed estimate (unverified). Result: 164 of 301 people aged 70+ who live alone have family in town.
- **Christmas Day (v4).** From 11:00 to 15:00, grown children and grandchildren head to their parents' or grandparents' home if those relatives are in and well. People at home re-decide every 30 minutes so a lazy morning doesn't hide the trip. At 14:30 the feed reports how many families gathered and how many older people living alone have no one round. These are programmed estimates, not survey values.
- **Daily-rhythm fixes (v4):**
  - Evening home time is checked against bedtime.
  - Someone running on empty eats outside mealtimes.
  - Visits end at closing time, including after a slow trip.
  - Date start times are spread from 18:30 to 20:00.
  - Quits are handed in at 7 am.
  - Daytime naps end in time for a shift.
  - Invitations fit around the friend's next commitment.
  - A guest leaves when every host has gone out or to bed.
  - A parent out while young children are home alone heads home.
  - Children ride in the car with a driving parent.
  - Street chats skip people walking together and people who talked in the last 2 hours.
  - Venue rotas stagger days off, and restaurants, cafés and gyms are staffed for all opening hours.
  - School-age children go to holiday day camp at their own school.
  - Pets stay in back gardens, and deer don't cross the river.

## 9. Animals

- US households with dogs/cats: current AVMA/APPA estimates differ by survey method and year; percentages not verified for this file (unverified).
- Typical dog walks/day: depends on dog, household, and health; no national representative daily count verified (unverified).
- Deer, squirrels, songbirds, and raccoons are plausible small-town wildlife, but local species and activity depend on region/habitat. Exact daily activity patterns: (unverified; use local wildlife references). Avoid spawning these as universal residents.

## 10. Existing life-simulation projects

- Stanford Generative Agents / Smallville: agents use memories, reflection, planning, and natural-language interactions to produce emergent town behavior. [Paper](https://arxiv.org/abs/2304.03442) — “memory stream, reflection, and planning.”
- a16z AI Town: open-source virtual town where LLM agents interact through a shared world/game loop. [GitHub](https://github.com/a16z-infra/ai-town) — “A virtual town where AI characters live, chat and socialize.”
- Project Sid: multi-agent civilization-scale simulation emphasizing emergent social/economic behavior. [Project page](https://www.altera.al/project-sid) — “multi-agent framework for simulating societies.”
- Dwarf Fortress: world history plus individual creature needs, relationships, jobs, and events. [Official site](https://www.bay12games.com/dwarves/) — “Create a dwarven fortress and try to help your dwarves survive.”
- The Sims: needs motives drive autonomous choices and player-directed activity. [EA overview](https://www.ea.com/games/the-sims/the-sims-4) — “fulfill their needs.”
- NetLogo: agent-based modeling environment for explicit rules and local interactions. [NetLogo](https://ccl.northwestern.edu/netlogo/) — “programming environment for agent-based modeling.”
- Mesa: Python framework for building agent-based models with agents, space, and data collection. [Mesa](https://mesa.readthedocs.io/) — “agent-based modeling in Python.”

## 11. Growth and seasons (v5)

- Build time: single-family homes took ~7.6 months from start to completion in 2024. [Census SOC: time to completion](https://www.census.gov/construction/nrc/data/time.html), [NAHB Eye on Housing](https://eyeonhousing.org/2025/09/single-family-homes-are-built-faster-in-2024/). Sites move through site work (first 15%), framing (to 55%), then closing in.
- Who moves: ACS 2024 shows household mobility at a record low, and movers skew young and toward renting. [GlobeSt on ACS 2024](https://www.globest.com/amp/2025/09/15/household-mobility-reaches-record-low-in-2024/). Apartments draw singles and roommates; houses draw families.
- Temperature: the daily normal high follows a cosine fitted to the NWS Des Moines normals (about −1 °C in January and 29 °C in July). [NWS DMX December normals](https://www.weather.gov/media/dmx/Climate/DSMDecX.pdf), [US Climate Data, Des Moines](https://usclimatedata.com/climate/iowa/united-states/3185).
- Calendar: Independence Day, Thanksgiving (the 4th Thursday of November, plus a school day off on Friday), summer break (June to about 23 Aug) and winter break.
- **Programmed, not measured:**
  - Net in-migration of 3% of households a year (a growing exurb; the US housing stock grows ~1%/yr).
  - 15-month apartment builds and 4-month shop fit-outs.
  - Builders' vacancy thresholds (4/7/10%).
  - A shop opens once residents per venue run 8% above where the town started.
  - 60% of newcomers arrive with a local job and 13% work remotely.
  - About 5% of homes start empty.
  - Move-outs are not modelled; arrivals are net.
- Country swap: the holidays, school calendar, climate fit, build times and migration rate are the parameters another country would replace.

## 12. Inventions, fights, creators, careers, traffic and foliage (v6)

**What other simulations taught us, and what we took**
- Generative Agents (Smallville): memory, then reflection, then plans, and each layer measurably adds believability. [Paper](https://arxiv.org/abs/2304.03442). Vivarium already has a memory stream and learned place and activity scores. v6 adds a learned layer for invention: the domains people care about shift with their own successes and failures and their friends' wins.
- Project Sid: agents that start the same specialise into roles over time. [Paper](https://arxiv.org/abs/2411.00114). Our version uses no LLM: job expertise and prior wins steer what each person tries to invent, and tenure steers who is promoted.
- Dwarf Fortress: personality comes through as remembered experiences and text rather than numbers. [Adams 2017, Characterization and Emergent Narrative](https://wileywiggins.com//documents/dorf/Adams%20-%20Characterization%20and%20Emergent%20Narrative%20in%20Dwarf%20F.pdf). Fights, raises, virality and inventions all leave first-person memories (🥊 💵 📈 💡).
- Sugarscape: inequality emerges from simple rules plus interaction. [NetLogo model](https://ccl.northwestern.edu/netlogo/models/Sugarscape3WealthDistribution). Before v6 every worker in a role earned one wage for life. Raises, promotions, royalties and creator income now let the wage and money spread develop over time.
- RimWorld storyteller: a pacing director that chooses events to make drama. [RimWorld wiki](https://rimworldwiki.com/wiki/AI_Storytellers). **Rejected**: it trades realism for story, so Vivarium keeps every event rate tied to a measured or labelled rate.
- Frameworks (Mesa, NetLogo, Agents.jl) run on desktop or server. Vivarium stays in browser TypeScript so it can run on a phone; no download was needed.

**Inventions** (src/sim/progress.ts)
- Recombinant growth: new ideas are combinations of existing ones, so the space of possible inventions grows with the stock of knowledge. [Weitzman 1998](https://dash.harvard.edu/entities/publication/73120378-853d-6bd4-e053-0100007fdf3b). We start from 15 technologies of 2026 and combine pairs. Later generations are harder (lower odds, longer projects).
- Need drives direction: everyday friction (cold commutes, chores, loneliness, illness, money worries, boredom) is sampled hourly per person and steers what they try.
- Rate check: Iowa ran about 0.9 utility patents per 1,000 residents a year. [Patent Leaderboard, Iowa 2025](https://www.patentleaderboard.com/2025/state/iowa).
- Firm formation: new firms are a small share of employers each year. [CRS on the Business Dynamics Statistics](https://www.congress.gov/crs_external_products/IF/PDF/IF12792/IF12792.2.pdf). A successful invention founds a company only when enough people adopt it.
- Adoption uses the existing word-of-mouth topic model. The Bass benchmarks (p ≈ 0.01–0.03, q ≈ 0.3–0.5 a year) are in Parameters.
- **Programmed:** project start odds (0.0003 × O² × (0.5+C) a day), effort per evening, abandonment, success odds, quality spread, patent filing share, the royalty share, the firm threshold (5% adoption; founders must be adults out of school), and the friction weights.

**Fights** (src/sim/conflict.ts)
- US simple assault: 14.4 victimizations per 1,000 persons aged 12+ in 2024. [BJS, Criminal Victimization 2024](https://bjs.ojp.gov/library/publications/criminal-victimization-2024). The calibration run gives 14.3 per 1,000 aged 12+ a year.
- **Programmed:** the base escalation odds per argument, the multipliers (bar ×4, late night ×2, age, sex, temper, hostility), the injury share (25%) and the reporting share (45%). There are no fights under age 14, and family rows involving a child stay verbal.

**Creators and streaming** (src/sim/media.ts)
- 18% of Americans 13+ create and share content (Edison Research 2025, via [PPC Land](https://ppc.land/nearly-one-third-of-young-americans-create-content-online-survey-finds/); secondary report).
- Streaming is 47.5% of US TV viewing (Dec 2025). [Nielsen The Gauge](https://www.nielsen.com/news-center/2026/streaming-shatters-multiple-records-in-december-2025-with-47-5-of-tv-viewing-according-to-nielsens-the-gauge/)
- **Programmed:** follower distribution, growth and churn, viral odds, income per follower, and the fame threshold (50k).

**Careers** (src/sim/careers.ts)
- The earnings-experience profile is concave: steep early, flatter late. [Mincer equation notes, U. Chicago Econ 350](https://cehd.uchicago.edu/wp-content/uploads/2021/01/Econ350-Mincer-Equation-HO-STATIC_2023-01-02a_jbb.pdf). Quits already follow JOLTS (about 2.0% a month in 2025). [BLS JOLTS](https://www.bls.gov/news.release/jolts.htm)
- **Programmed:** the raise size (about 5% early in a career down to 0.5%, scaled by conscientiousness) and the promotion odds after two years. With no room above them at their own workplace, people step up by taking a better role at another employer of the same kind.

**Traffic** (src/render/traffic.ts, render-only)
- Delivery trucks, semis, regional jets and turboprops, small planes and summer boats run on programmed schedules (see that file). They don't touch the simulation's random stream.

**Foliage** (src/render/town.ts, src/sim/calendar.ts `foliage`)
- Deciduous trees leaf out from late April, are full by mid-May, turn in late September to October, and are bare by early November. The day numbers are programmed estimates for central Iowa.

### Visual realism pass (v6.1)
- Daylight saving time: the sun now follows US DST (second Sunday in March to first Sunday in November, Energy Policy Act of 2005), so June sunsets fall near 9 PM instead of 8 PM.
- Ground by season: lawns green up in April and go dormant after November frosts. Fields follow the Iowa corn calendar (planted late April–May, dry down from late August, harvest in October; USDA NASS *Usual Planting and Harvesting Dates*). **Programmed:** the exact ramp days and colours.
- Low-slope commercial roofs are drawn as grey membrane (most US flat roofs are TPO, EPDM or modified bitumen, usually light grey or white). Businesses and apartment blocks sit on paved lots with painted stalls where the forecourt is deep enough.
- After dark, ground colours fade towards grey-blue (night vision relies on rods, which can't see colour).
- Weather you can see: trees bend and sway with the simulated wind (hard in storms). Part-cloudy days drop drifting cloud shadows on the ground (none when clear or fully overcast). Roads darken while wet and dry over about 3 sim hours. The river runs downstream and roughens with wind. **Programmed:** sway size, shadow pattern, drying time.
- Chimney smoke shows heating: an occupied home vents when it's below 13 °C (55 °F) outside, more the colder it gets. US heating-degree-days use a 65 °F base, but furnaces in practice switch on somewhat below that, so 55 °F is **programmed**. Factory stacks steam while anyone is working there.
- Fireworks: the town show fires from the park nearest the town hall on July 4 from 9:30 to 10 PM (US municipal shows usually start around dusk, roughly 9–9:30 PM in early July), and there's a short burst at New Year's midnight. Shells burst 130–190 m up and 40–60 m wide, about the size of 3-inch consumer-display shells. A storm cancels the show. The show is visual only and the sim never sees it. Timing and sizes are **programmed**.


```ts
sleepHours: { weekday: 8.80, weekend: 9.59 } // ATUS 2024, civilian average
workHoursIfWorked: { weekday: 8.44, weekend: 5.77 } // ATUS 2024, full-time employed
mealHours: { weekday: 1.18, weekend: 1.36 } // ATUS
householdHours: { weekday: 1.87, weekend: 2.35 } // ATUS, all household activities
childcareHours: { weekday: 0.38, weekend: 0.37 } // ATUS, household childcare
socialHours: { weekday: 0.44, weekend: 0.94 } // ATUS
TVHours: { weekday: 2.36, weekend: 3.16 } // ATUS
exerciseHours: { weekday: 0.30, weekend: 0.33 } // ATUS sports/exercise/recreation
workSchedule: { daytime: 0.852, evening: 0.053, night: 0.034, rotating: 0.019 } // BLS 2024-25
remoteCapableWork: { hybrid: 0.52, remote: 0.27, onsite: 0.21 } // Gallup 2025; subset only
householdSizeMean: 2.53 // ACS 2020-24
livingAloneHouseholds: 0.288 // ACS 2020-24; male+female householder
socialLayers: [1.5, 5, 15, 50, 150] // Dunbar-style approximate rings
closeFriendsNoneShare: 0.12 // American Perspectives Survey 2021
onlineMeetCoupleShare: 0.39 // heterosexual couples, survey 2017
bigFiveZ: { mean: 0, sd: 1 } // standardization convention, not universal norm
rogersAdopters: [0.025, 0.135, 0.34, 0.34, 0.16]
bassAnnual: { p: [0.01, 0.03], q: [0.3, 0.5] }
decemberDaylightHoursAt40N: 9.3 // approximate solstice; verify by coordinates
needDecayRates: null // no universal research calibration
panicRate: null // no universal research calibration
rumorRate: null // no universal research calibration
simpleAssaultPer1k12plus: 14.4 // BJS NCVS 2024
streamingShareOfTV: 0.475 // Nielsen Dec 2025
creatorShare13plus: 0.18 // Edison 2025 (secondary)
patentsPer1kIowa: 0.9 // Patent Leaderboard 2025
quitsPerMonth: 0.020 // BLS JOLTS 2025 average
```

## 13. Manhattan, New York (real-map region)

What's real and where it comes from:
- **Streets, buildings, parks, water, piers:** OpenStreetMap (Geofabrik New York extract, 2026-12). All ~79k building footprints (and mapped `building:part`s, which give towers their setbacks) are drawn at their mapped height (`height`, else `building:levels` × 3.3 m + 1 m, else 10 m); facade style comes from `building:material`/`building` tags and height (glass towers, pre-war stone, brownstone, brick walk-up, industrial, civic).
- **Shoreline:** NYC Department of City Planning borough boundaries (NYC Open Data `gthc-hcne`, water excluded). New Jersey is a hand-traced outline (Bayonne to Englewood Cliffs), accurate to roughly 100 m.
- **Bridges:** deck and tower heights are approximate published clearances/heights: Brooklyn Bridge towers 84 m, GWB 184 m, Manhattan Bridge 103 m, Williamsburg 101 m.
- **Climate:** Central Park 1991–2020 normals (NOAA NCEI): January high 4.2 °C, July high 29.4 °C.
- **People:** the simulation runs a sample of residents (default 6,000, not 1.6 million). Venues are sampled at the small town's per-resident rate, placed in real buildings, so their spread follows the real city. About 22% of residents own a car (ACS: roughly 1 in 5 Manhattan households); the rest walk or take the subway (modelled as a 250 m/min trip between the nearest street points).
- **Population shown:** 1,694,251, the 2020 Census count for New York County. The full simulation still runs ~6,000 residents; the rest exist as visual street life (below), so the counts look like the real city without simulating every life.
- **Street life (visual only, never touches the simulation's random stream):** pedestrian density peaks near 1 person per 2.4 m of sidewalk at the busiest blocks (Times Square counts by the Times Square Alliance run ~300–380k a day), scaled by a building floor-space activity grid and the hour of day. Traffic follows OSM one-way tags and lane widths, uses the Intelligent Driver Model (Treiber, Hennecke & Helbing 2000) and fixed 90 s signals with a green wave along the avenues (NYC DOT uses ~90 s cycles in Midtown). Yellow cabs are ~14–44% of cars depending on area (Schaller 2017, "Empty Seats, Full Streets": cabs and app cars are over half of Midtown core traffic). Buses run on long avenues/crosstown streets, ~5% of vehicles; trucks ~12%.
- **Staten Island Ferry:** Whitehall–St. George, a 25-minute crossing, every 15 min at rush hours and 30 min otherwise (NYC DOT schedule).
- **Rooftop water tanks:** about a third of 6–25-storey non-glass buildings carry one (NYC has an estimated 10,000+ wooden tanks).
- **Glass and screens:** curtain walls reflect the sky (Fresnel, brighter higher up); buildings facing the Times Square bowtie carry animated LED screens (the zoning district requires illuminated signs there).
- **Bridges:** suspension cables, suspenders and backstays on the four suspension bridges; Roebling's diagonal stays and the granite double-arch towers on the Brooklyn Bridge; the Manhattan Bridge in its blue-grey paint.
- **Trains:** every open-air subway and Metro-North track in OSM (the els, the Manhattan/Williamsburg Bridge tracks, the Park Avenue Viaduct) with steel viaducts on columns every ~15 m; tunnel sections are hidden. Trains of 10 IRT cars (15.6 m) or 8 B-Division cars (18.3 m), Metro-North M8 coaches 25.9 m; headways ~3 min at rush hour, 6 min daytime, 10 min evening, 20 min overnight on a track (MTA timetables, approx.). 451 mapped station entrances get the green-globe stair railings.
- **Roads:** markings follow NYC DOT's street design manual in spirit: double yellow centre lines on two-way streets, 10 ft dashes / 30 ft gaps between lanes, high-visibility ladder crosswalks and stop bars at junctions; lane counts from OSM `lanes` where tagged. Asphalt shows wear, repair patches and grain.
- **Facades:** pre-war masonry gets a cornice with its shadow line, a belt course over the shopfronts and window lintels (in the facade shader, so it costs no geometry).
- **Not modelled yet:** underground trains, roof parapets, the other boroughs beyond ~1.2 km of Manhattan (only their towers over 60 m are drawn), deer/horses/cows (left out on purpose).
