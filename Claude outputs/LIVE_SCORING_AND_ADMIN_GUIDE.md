# Gold Body Zone — What Changed & Complete Platform Guide

This guide covers **(A) every change made**, **(B) how to deploy it safely**, and **(C) how to use the whole platform on competition day**, step by step.

---

## A. What was changed

### 1. Admin pages no longer visibly reload
- **Registrations page:** the automatic refresh (every 15 s) is now **silent**. New registrations and payment updates appear in place. There is no spinner and the table doesn't flash.
- All new screens (Live Scoring, Category Board, Verification) refresh silently too.
- The **Refresh** button still shows a spinner when you press it yourself.

### 2. Registration counters are now overall
In **Registrations → open a competition**, the four boxes **Total · Confirmed · Paid · Unpaid/Pending** now count the **whole competition**, not only the 15 rows on the current page. They follow the **All / Online / Manual** tab.

### 3. Category-wise participants (Manage Competitions + Registrations)
- **Registrations → competition:** a new **Participants by Category** panel shows every category from the competition setup (weight / height / open, plus groups). It shows counts for total, paid, pending, trunk numbers given and verified. **Click a category to filter the table**, and click it again (or the ✕ chip) to show all again.
- **Manage Competitions → open a competition → new “Categories” tab:** the same breakdown. Click a category to see its participants with trunk numbers, weight/height, gym and status. Each row has an **Edit** button.

### 4. Judge section → new “Judging Control Room” with 4 tabs
| Tab | Purpose |
|---|---|
| **Live Scoring** | Create judges, share private links, and run Round 1 → Round 2 → Round 3 live |
| **Participant Verification** | Search a participant (nothing is listed until you search), verify, edit all details, assign trunk number |
| **Category Board** | Every category → its participants with trunk numbers, all editable |
| **Judges & Classic Sessions** | The **old judge system, exactly as before**, with nothing changed |

### 5. New judge screen for judges
- Each judge gets a **separate private link**: `https://bodybuildingassociationnashik.site/score/<private-code>`.
- Judges see **only trunk numbers**. They never see names, gyms or any other participant details, and no judge can see another judge’s sheet.
- The screen looks like the paper forms: **Form 1** (Selection with X), **Form 2** (Rank) and **Form 3** (Title winner), each with the red circled form number.
- After the admin closes a form, every judge’s screen turns **black** until the next form opens.

### 6. Backend / database (additive only, no existing data touched)
- New migration `0013_add_live_scoring_and_verification`:
  - `registrations.verified_at` (the “verified at venue” marker)
  - `competition_judges.access_token` (each judge’s private link)
  - new tables `live_heats`, `live_heat_submissions`, `live_competition_states`
- New API routes: `/api/admin/live/...` (admin only) and `/api/scoring/:token` (the judge link).
- The admin request limit was raised (300 → 1000 per 15 min), and the live tools have their own higher limit, so the admin is never blocked on event day.
- Payment status still **cannot** be edited by hand. It is set only by verified payments, as before.

---

## B. Deployment (do this once, before the event)

> ⚠️ Take a database backup first.

On the VPS, inside the project folder:

```bash
# 1. Backup
docker compose exec -T db pg_dump -U gbz -Fc gold_body_zone > ~/gbz-backup-$(date +%F-%H%M).dump

# 2. Get the new code (git pull, or copy the changed files)
git pull

# 3. Rebuild images
docker compose build backend frontend

# 4. Apply the new database migration (additive, safe)
docker compose run --rm backend npx prisma migrate deploy

# 5. Restart
docker compose up -d backend frontend

# 6. Check
docker compose ps
curl -s https://bodybuildingassociationnashik.site/api/health
```

**If you skip step 4,** the Live Scoring screens show: *“Live scoring tables are missing. Please run the database migration”*. Run step 4 and refresh.

**Rehearse before the event:** run one full test (Round 1 → 2 → 3) on the real competition with test judges. Then press **Reset scoring** (type `RESET`). This clears only the scoring data. Participants, payments and trunk numbers are not touched.

---

## C. How to use the platform

### C1. Before the event — check registrations
1. **Admin → Registrations →** click the competition.
2. Check the four overall counters (Total / Confirmed / Paid / Unpaid).
3. Use the **Participants by Category** panel to see how many are in each category. Click a category to list only them.
4. **Somebody pays in cash at the venue:** click **Manual Registration** and enter the **same email** they registered with, with payment method **Cash**. The existing unpaid registration is updated to **Paid + Confirmed**, and no duplicate is created.

### C2. Trunk numbers
Two ways (both write to the same place, so they show up everywhere):
- **Bulk:** Manage Competitions → competition → **Trunk Numbers** tab → **Assign Trunk Numbers**. This needs registrations to be closed, and it never renumbers anyone.
- **One by one at the desk:** Judge → **Participant Verification** (see C3). Type the number, or press **Next free** to get the lowest free number.

Trunk numbers must be unique inside a competition. The system blocks duplicates and tells you who already has that number.

### C3. Participant verification desk (check-in)
1. **Judge → Participant Verification →** choose the competition.
2. Nobody is listed. **Type to search:** name (any word order), email, mobile number, registration code (e.g. `REG-202611-3D47E6`), **trunk number**, gym, district or **Aadhaar last 4 digits**.
3. Click the participant → the **Verify & Edit** window opens. You can change **everything**:
   - Trunk number (with **Next free**)
   - Category and group
     - If you type the real **weight/height**, the system suggests the matching category (e.g. *“matching category is 55–60 kg → Move to 55–60 kg”*).
   - Weight, height, age, gender, name, email, mobile, district, gym / individual, registration status
4. Press **Save & Mark Verified** (or **Save Changes**). A blue shield ✓ marks the participant as verified.
5. **Changes apply everywhere immediately:** registrations list, exports, category panels, trunk-number list, and the judges’ forms. Example: a participant moved from 0–55 kg to 55–60 kg now appears only in 55–60 kg.

> Only **Confirmed + Paid** participants **with a trunk number** appear on judges’ forms.

### C4. Category board (during the event)
**Judge → Category Board →** choose the competition → click a category. This lists all participants of that category with trunk numbers. You can filter by group or by text. **Edit** opens the same edit window (trunk number included). The same view is available in **Manage Competitions → competition → Categories**.

### C5. Create judges and share links
1. **Judge → Live Scoring →** choose the competition (or use **Create Judge** at the top-right and pick the competition in the form).
2. In **Judges Panel** press **Create Judge**, choose the **competition**, and enter name (+ phone for WhatsApp).
   - **Add existing** adds a judge from the directory instead.
3. Every judge gets a numbered card (J1, J2, J3 …) with:
   - **Copy** — copies the private link
   - **WhatsApp** — opens WhatsApp with the link (straight to the judge’s number if a phone was entered)
   - **↗** — opens the judge screen (to test)
   - **⟳** — makes a **new** link (the old one stops working, which is useful if a link was shared by mistake)
   - **🗑** — removes the judge from this competition (submitted sheets are kept)
4. Send **each judge only their own link**. A judge sees “Please wait” until you open a form.

### C6. ROUND 1 — Form 1 (voting / elimination), category by category
1. **Live Scoring → Round 1 · Form 1.** Every category is listed with how many are ready. A warning shows if anyone has no trunk number.
2. **You choose which category competes first:** press **Start Form 1** on that category.
3. In the pop-up choose how many X marks each judge may give: **No limit**, **Up to 5 / 10 / 15 / 20**, or a **custom number** (e.g. 25 for big categories). If the category has groups, you can run just one group.
4. Press **Start on judges’ screens**. Every judge immediately sees Form 1 with the category’s trunk numbers in a two-column sheet (like paper) and taps **X** next to their choices → **Submit sheet**.
5. The orange **“Live on judges’ screens”** box shows **who has submitted** (✓) and who is pending.
   - If a judge made a mistake, press the small 🔓 next to their name to **reopen their sheet**.
   - **Cancel this form** discards it.
6. When everyone has submitted, press **Close & Show Results**. All judge screens turn **black**, and the results open:
   - **Position, trunk no., name, votes**, and **which judge marked whom** (J1 ✕, J2 ✕ …)
   - The highest votes are at the top.
7. **Equal votes:** a yellow box shows **“Tie at position N”**. This is optional and up to you:
   - Press **Compete again (tie-break)**. Only the tied trunk numbers go to the judges on Form 1 again (default: each judge marks 1).
   - Close it the same way. **The winner keeps the position, the loser(s) become OUT.** If they tie again, repeat.
8. **Send the winner to Round 2:** the top participant is pre-ticked. Press **Confirm 1 for Round 2**. If the top is tied and you don’t want a tie-break, tick the winner manually. The category shows **“Winner sent to Round 2”**.
9. Repeat for every category. **Re-run Form 1** reruns a category completely if needed (the latest run counts).

### C7. ROUND 2 — Form 2 (ranking, no elimination)
1. **Round 2 · Form 2.** It shows all **finalists** (one winner from each category).
2. Press **Start Form 2 (Ranking)**. The system warns if some category has no winner yet.
3. Judges see Form 2: each trunk number with rank buttons (1, 2, 3 …). **1 = best.** Each rank can be used once, and duplicates are blocked → **Submit sheet**.
4. Press **Close & Show Results** → the judges’ screens go black. The result table shows each judge’s rank per participant and the **Total**. **The lowest total = 1st position.**
5. **Same total = same rank:** press **Compete again (Form 2)**. Only those finalists are ranked again among themselves and get new positions. Nobody is eliminated.

### C8. ROUND 3 — Form 3 (titles)
1. **Round 3 · Form 3.**
2. *(Optional — judges vote)* Press **+ Add a title to Form 3**. A **searchable list** of standard titles opens (Overall Champion, Title Winner, Best Poser, Most Improved Body Builder, Most Muscular, Best Physique, Best Performer, Best Symmetry, Best Abs, Best Legs, … 40 titles).
   - Type to search.
   - To add your own title (e.g. “Mr. Nashik 2026”), type it and press **Add custom title**.
   - Then press **Send Form 3 to judges**. Each judge taps one trunk number per title → submit.
   - Close it the same way. You see the votes per title, then press **Use judges’ votes in the awards below**.
3. **Final title awards:**
   - **Round 2 #1 → Overall Champion** fills the main title for the top-ranked finalist.
   - **+ Add title** adds a row: pick a title (searchable) and the winner. Finalists are listed with their rank first, then all other participants.
   - Press **Save title awards**.

### C9. Final results
**Final Results** tab shows titles, the Round 2 final ranking and Round 1 category winners. **Print results** prints only this results sheet (black on white).

### C10. Several competitions live at the same time
Each competition is independent: its own judges, links, forms and results. Open each one from **Judge → Live Scoring**. Cards show **“Form live”** or **“Round N”**.

### C11. Rules built into the system (to prevent mistakes)
- Only **one form open at a time** per competition.
- A form can’t start if any confirmed participant in that category has **no trunk number**.
- A judge can submit a sheet **only once** (the admin can reopen it). Sheets sent after closing are rejected.
- A tie-break is allowed **only between participants who are really tied**.
- Judges’ links never expose names; a removed judge’s link stops working immediately.
- Closing a form with pending judges asks for confirmation (their sheets won’t count).
- **Reset scoring** needs you to type `RESET`, and it never touches participants or payments.

### C12. Classic judge system (unchanged)
**Judge → Judges & Classic Sessions** is the previous workflow, exactly as it was: judges directory, start session, temporary links, semifinalists, rankings, winner titles and results. Note that this old screen still shows participant names to judges, as it always did. For tomorrow, use **Live Scoring**, which shows trunk numbers only.

---

## D. Quick troubleshooting
| Problem | Fix |
|---|---|
| “Live scoring tables are missing…” | Run `docker compose run --rm backend npx prisma migrate deploy`, then restart the backend |
| A judge says “Link not valid” | Their link was regenerated or they were removed; copy the current link from Judges Panel |
| A participant is missing from a judge’s form | They must be **Confirmed + Paid + have a trunk number** and be in that category; fix it in Verification, then **Re-run Form 1** if the form already closed |
| A judge submitted wrong marks | While the form is open, press 🔓 next to their name; they submit again |
| A cash payer shows Pending | Manual Registration with the same email, method Cash |
| A wrong category/group was started | **Cancel this form**, then start the correct one |
