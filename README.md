# Courtside

Free volleyball scoring and stats for players and families.

- **Score and stats:** tap a player, tap what happened. Aces, kills, blocks and errors update the score by themselves.
- **Score-only mode:** big +1 buttons for a parent who just wants to keep score.
- **Live view:** families follow the score and play-by-play from anywhere.
- **Team codes:** private teams need a code. A separate scorer code lets someone keep score.
- **Player profiles:** players add their own height, vertical, school, club and goals. Only people with the team code can see them.
- **Season stats:** every game adds up.
- **Game film:** record with the phone's camera in Courtside. Every logged play lines up with the video, so you can jump to any play or watch a highlight reel.

## How the files fit together

| File | What it does |
|---|---|
| `index.html` | The page shell. Loads the fonts, `style.css` and `app.js`. |
| `style.css` | All the colours, layout and the court drawing. |
| `app.js` | The app: game rules, screens, buttons, stats, film. |
| `store.js` | Saving and loading data. Uses Firebase when it's set up, otherwise demo mode on this device. |
| `firebase-config.js` | Your Firebase project's settings go here. |
| `firestore.rules` | Security rules: who can read and change what. |

## Try it first (demo mode)

Demo mode works with no setup. Data saves on that one device only.

Because `app.js` is a JavaScript module, the page has to be opened from a web server, not by double-clicking the file. The easiest way is to finish Part 1 below (GitHub Pages) and open your new link.

To test the live view in demo mode, open the page in two tabs. Keep score in one and watch the other update.

---

## Part 1: Put it online with GitHub Pages (free, about 10 minutes)

1. Make a free account at **github.com**.
2. Click **+** (top right) → **New repository**. Name it `courtside`, set it to **Public**, and click **Create repository**.
3. On the new repository page, click **uploading an existing file**. Drag in every Courtside file (`index.html`, `style.css`, `app.js`, `store.js`, `firebase-config.js`, `firestore.rules`, `README.md`) and click **Commit changes**.
4. Go to **Settings** → **Pages**. Under "Branch," pick **main** and **/ (root)**, then click **Save**.
5. Wait a minute or two and refresh. GitHub shows your link, something like `https://YOUR-NAME.github.io/courtside/`.

Courtside now works in demo mode at that link, and the camera works too.

## Part 2: Turn on logins and live sharing with Firebase (free, about 15 minutes)

1. Go to **console.firebase.google.com** and sign in with a Google account. Click **Create a project**, name it `courtside`, and click through (you can turn Google Analytics off).
2. **Add a web app:** on the project home page, click the **</>** (Web) icon. Name it `courtside` and click **Register app**. You'll see a block of code with `const firebaseConfig = { ... }`. Copy the values (apiKey, authDomain, projectId and the rest) into `firebase-config.js`.
3. **Turn on sign-in:** in the left menu, open **Build → Authentication → Get started**. Under **Sign-in method**, turn on **Google** (pick a support email) and **Email/Password**.
4. **Allow your website:** still in Authentication, open **Settings → Authorized domains → Add domain** and add `YOUR-NAME.github.io`.
5. **Create the database:** open **Build → Firestore Database → Create database**. Pick a location near you (for Ontario, `northamerica-northeast2 (Toronto)` works), and choose **Start in production mode**.
6. **Add the security rules:** open the **Rules** tab in Firestore, delete what's there, paste in the whole `firestore.rules` file, and click **Publish**.
7. **Upload the new config:** on GitHub, open `firebase-config.js`, click the pencil icon, paste in your values, and click **Commit changes**. Wait a minute for Pages to update.

Open your link. You should now see **Sign in to Courtside** instead of the yellow demo banner.

### Checking that the rules work

In Firestore → Rules, click **Rules Playground**. Try a `get` on `/teams/someTeamId` while signed out. It should be **denied** unless that team is public.

## Using it with a real team

1. The coach or stats keeper signs in and taps **Create a team**.
2. In **Team**, add the roster and the starting lineup. Choose public or private.
3. Share the **team code** with players and families, and the **scorer code** with anyone who will keep score.
4. In **Game**, type the opponent and tap **New game**.
5. Optional: on a second phone on a tripod, open **Film → Record with Courtside**.

## Good to know

- **Free limits:** Firebase's free plan allows about 50,000 reads and 20,000 writes a day. A game logs a few hundred plays, and each live watcher reads each one, so 30 people watching a full match fits easily.
- **Video stays on the phone that recorded it.** It's saved in small pieces as it records, so long games are safe. Use **Save to phone** to keep a copy in your camera roll or files.
- **One scorer per game.** If two people score the same game at once, their taps can overwrite each other.
- **Privacy:** on a public team, anyone with the link sees player names and jersey numbers. Many teams use first name and last initial. Profiles always need the team code.

## Ideas for what's next

- Libero tracking, which lets the libero swap in for back-row players without using a sub
- Charts showing each player's stats game by game
- Spreadsheet export
- Serve placement heat map
- Turning it into a phone app with Capacitor
