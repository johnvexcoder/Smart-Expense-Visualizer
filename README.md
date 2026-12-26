# Smart Expense Visualizer

A monthly expense dashboard in Philippine pesos (₱). It answers one question first: **how much have I spent this month, and am I within budget?** Then it shows where the money goes and how spending trends over the last six months.

Everything runs in the browser. Expenses, budgets and categories are stored in `localStorage`: no account, no server-side storage, no tracking. Spring Boot only serves the page.

## Quick start

Requirements: Java 17+ and Maven 3.6+.

```bash
mvn spring-boot:run
```

Open http://localhost:8080. To explore without typing data, open **Data → Load sample data** (sample rows are labelled and can be removed in one click without touching your own entries).

Build a runnable JAR:

```bash
mvn clean package
java -jar target/smart-expense-visualizer-1.0.0-SNAPSHOT.jar
```

Change the port with `--server.port=3000` (or `-Dspring-boot.run.arguments="--server.port=3000"` with Maven).

## Deploy to Vercel

Live: https://smart-expense-visualizer-weld.vercel.app

The app needs no server logic, so Vercel hosts it as a static site (Vercel has no Java runtime). `vercel.json` copies `index.html`, `css/` and `js/` into `dist/` at build time.

Deploys are made from local files, not from GitHub. With the [Vercel CLI](https://vercel.com/docs/cli) installed and logged in:

```bash
./deploy.sh            # production
./deploy.sh --preview  # preview deployment
```

The script uploads a clean temporary copy without `.git`, so the Vercel project stays unconnected to the repository and pushes never trigger a deploy. The project link is kept in `.vercel/project.json` (git-ignored).

## Features

**Month status**
- Spent this month against the total budget, with a meter and a marker for how far through the month you are
- Remaining budget and a safe daily amount for the rest of the month
- Comparison with the previous month at the same point in the month
- Projected month-end total, with a warning when the pace will overshoot the budget
- Browse any month with the month switcher, or by selecting a bar in the trend chart

**Categories and budgets**
- Per-category spend with its share of the month and progress against its budget; over-budget categories are flagged with an icon and label
- **Edit categories**: rename, recolour, reorder or remove any category, including the defaults, and add your own (up to 20 characters). Removing a category moves its expenses to one you choose; Undo is available after saving
- Per-category monthly budgets, set in the same editor
- Select a category to filter the transaction list to it

**Transactions**
- Quick-add form (date defaults to today in your local time zone)
- Inline editing, delete with **Undo**, search, category filter, and sortable columns
- The list header names the range in view, e.g. "Showing 4 of 13 expenses in December · Dec 7 – Dec 24"

**Data**
- Export all expenses to CSV (Excel-friendly, guarded against spreadsheet formula injection)
- Import CSV with validation and duplicate detection
- Delete all data, with confirmation and a short undo window

**Accessibility and polish**
- Full keyboard use: `N` focuses the add form, `/` focuses search, `Esc` cancels editing or closes the menu
- Named controls, visible focus rings, sort state exposed with `aria-sort`, live announcements for changes
- Light and dark themes (follows your system until you choose), no flash on load
- Category colours come from a colour-blind-safe palette validated for both themes; every bar is paired with a visible label and amount
- Respects reduced-motion settings; responsive down to small phones (the table becomes a list)

## Tech stack

| Technology | Purpose |
|---|---|
| Java 17, Spring Boot 3.3 | Serves the page (no API yet) |
| Thymeleaf | Page template |
| Tailwind CSS (Play CDN, pinned 3.4.17) | Styling |
| Plain HTML/CSS charts | Category meters, share bar, six-month trend |
| Vanilla JavaScript | All application logic |
| localStorage | Persistence |
| Inter (Google Fonts) | Typeface |

## Project structure

```
Smart-Expense-Visualizer/
├── pom.xml
├── vercel.json                    # Static deploy config for Vercel
├── deploy.sh                      # Local deploy to Vercel
└── src/main/
    ├── java/com/example/expense/
    │   ├── ExpenseVisualizerApplication.java
    │   └── DashboardController.java
    └── resources/
        ├── templates/index.html   # Page markup, icon sprite, Tailwind config
        └── static/
            ├── css/styles.css     # Theme tokens and styles Tailwind doesn't cover
            └── js/app.js          # State, rendering, validation, CSV, events
```

## Data model

Stored in `localStorage` under these keys:

| Key | Shape |
|---|---|
| `expenses` | `[{ id, description, amount, category, date: "YYYY-MM-DD", createdAt?, sample? }]` |
| `categories` | `["Hosting", "Tools", "Software", "Courses", ..., "Other"]` |
| `budgets` | `{ "Hosting": 3500, ... }` (pesos per month) |
| `categoryColors` | `{ "Marketing": 5 }` (palette slot for custom categories) |
| `theme` | `"light"` or `"dark"` |

Amounts are summed in centavos to avoid floating-point rounding. Data saved by the previous version of the app loads unchanged.

## CSV format

```csv
Date,Description,Category,Amount (PHP)
2026-12-02,AWS Lightsail,Hosting,1450.00
```

Dates must be `YYYY-MM-DD`. Unknown categories are created on import; rows that are invalid or exact duplicates are skipped and counted.

## Notes for production

- The Tailwind Play CDN compiles styles in the browser and logs a warning. For production, compile Tailwind with its CLI and serve the generated CSS. The CDN doesn't send CORS headers, so Subresource Integrity can't be used on it.
- `/health` currently redirects to `/`; Spring Boot Actuator would give a real health endpoint.

## Roadmap

- REST API and database persistence (deliberately not started yet)
- Recurring expenses
- Compiled Tailwind build and automated tests

## License

Open source for portfolio and educational use.

## Credits

Made by [Johnvexcoder](https://johnvexcoder.github.io).

<p>
  <a href="https://johnvexcoder.github.io"><img src="https://img.shields.io/badge/Portfolio-johnvexcoder.github.io-4F46E5?style=for-the-badge&logo=googlechrome&logoColor=white" alt="Portfolio"></a>
  <a href="https://github.com/johnvexcoder"><img src="https://img.shields.io/badge/GitHub-johnvexcoder-181717?style=for-the-badge&logo=github&logoColor=white" alt="GitHub profile"></a>
  <a href="https://github.com/johnvexcoder/Smart-Expense-Visualizer"><img src="https://img.shields.io/badge/Repository-Smart--Expense--Visualizer-181717?style=for-the-badge&logo=github&logoColor=white" alt="Repository"></a>
</p>

## Support

If this project helps you, you can support my work on Ko-fi:

<a href="https://ko-fi.com/johnvexcoder"><img src="https://ko-fi.com/img/githubbutton_sm.svg" alt="Support me on Ko-fi"></a>

[ko-fi.com/johnvexcoder](https://ko-fi.com/johnvexcoder)
