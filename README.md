# amd-apps

Games designed for people with low vision, especially **macular degeneration**
(loss of central vision). They run in a web browser, work best on an iPad, and need
no server or account.

| App | What it is |
|---|---|
| [Word Guess](word-guess/) | Guess a hidden 4- or 5-letter word. Giant letters, spoken clues. |
| [Word Flower](word-flower/) | Make as many words as you can from seven big letters. Spoken hints. |
| [Gin Rummy](gin/) | Standard gin rummy against the computer. Giant cards, spoken moves, hints. |
| [Cribbage](cribbage/) | Two-player cribbage against the computer, to 121. Spoken counting, a pegboard. |
| [Texas Hold'em](poker/) | No-limit hold'em against 1–5 computer players, with a "What did I do wrong?" review. |

## Layout

Each app lives in its own folder and gets its own web address, under a shared home
page that links to all of them:

```
https://<your-github-username>.github.io/amd-apps/              ← home page (index.html)
https://<your-github-username>.github.io/amd-apps/word-guess/   ← Word Guess
https://<your-github-username>.github.io/amd-apps/<next-app>/   ← future apps
```

To add an app: create a new folder with its own `index.html`, and add a card for it
to the root `index.html` (copy the Word Guess `<a class="app">` line) and a row to the
table above. Each app keeps its own settings and can be added to the iPad Home Screen
separately.

The card games share code in `shared/`: `cards.js` (card names, sorting, shuffling),
`ui.js` (saved settings, speech with pauses and Safari workarounds, big cards,
hold-to-enlarge, panels, How to play, the common Menu settings) and `cards.css` (the
themes, the Atkinson Hyperlegible font, cards, buttons and panels). A new card game
loads those first and adds its own `engine.js`, `app.js` and `style.css`; its service
worker caches the shared files too.

## Word Guess

Guess the hidden word. After each guess, every letter shows whether it is in the
right spot, somewhere else in the word, or not in the word at all.

### Low-vision design

- **One big row at a time.** Instead of a grid of six small rows, you see only your
  current guess in giant letters. Past guesses are one tap away under **Guesses**.
- **A "Known" line** under the guess sums up everything learned so far, so you never
  have to scan old guesses: letters already placed, plus "Also in word" letters.
- **Shape, not just color:** right spot = green **square** with ✓; in the word but
  wrong spot = orange **circle** with ↔; not in the word = dim, dashed outline with ✕.
  Green vs. orange is used because macular degeneration often weakens blue/yellow
  discrimination first.
- **Everything can be spoken.** Each tapped letter is said aloud ("B, as in ball"),
  results are read after each guess, **Clues** reads a full summary ("The first
  letter is C. The word also has R, but not in the third or fifth spot…"), and
  tapping any letter tile on screen says what it is.
- **High contrast** themes (yellow on black by default, also white on black and black
  on white), two size settings, and the
  [Atkinson Hyperlegible](https://brailleinstitute.org/freefont) font, designed by
  the Braille Institute for low-vision readers.
- **Large keys** in QWERTY order (or A-B-C), the same place every time.
- **No timers, gentle mistakes.** Made-up words don't use up a guess; you can turn
  off the real-word check or the guess limit entirely.
- **Works offline** once loaded, and remembers the game in progress, settings and
  win streak on the device.

## Word Flower

Seven letters are arranged as a flower: one in the middle and six around it. Make
words of 4 or more letters; every word must use the middle letter, and letters can
be reused. Four-letter words score 1 point, longer words 1 point per letter, and a
word that uses all seven letters scores 7 extra. Each puzzle has 20 to 45 familiar
answer words; any other real word is accepted as a "bonus word".

Low-vision design (same themes, sizes, font and speech settings as Word Guess):

- **Seven giant round letter buttons in fixed places.** The middle letter is solid
  (inverted colors) with a ring, so it stands out without relying on color. The six
  outer letters start in A-B-C order clockwise from the top; **Shuffle** rearranges
  them and reads out the new order.
- **The word being built is shown huge** and shrinks only as much as needed to fit.
- **Spoken feedback** for every letter tapped, every word checked ("Yes! bold, 1
  point"), and gentle reasons when a word isn't accepted ("Every word must use the
  middle letter, B").
- **Tap the score** to hear your rank, points and how many words are found.
- **Hints**: hear the letters, get a clue ("a 6-letter word starting with BO"), have
  the clue's word told to you, and see how many words are left for each first
  letter.
- **My words** lists found words in large type, reads them aloud, and can show the
  words not yet found.
- Puzzles never use S, so there are no easy plurals. There are about 3,500 puzzles,
  numbered the same on every device. Each device starts at a random one, then plays
  them in order, so none repeats until all have been played. **Menu → Puzzle number**
  shows the current number and can jump to any puzzle, so two people can play the
  same one; play carries on in order from there.

The word lists are built by `tools/build_flower.py` from SCOWL (common words, no
names) filtered by everyday frequency, with `tools/flower_blocklist.txt` removing
rude words.

## Texas Hold'em

No-limit Texas Hold'em against 1 to 5 computer players (chosen in the Menu, default 3),
blinds 10/20, 1,000 chips each. It's an endless table: anyone who runs out buys back in.

- **The table:** each opponent's name, playing style, chips and last action, with the
  dealer button; the five shared cards and the **pot** in large type; your two cards
  bigger still, with your hand in words ("Your best hand: two pair, kings and 7s") and
  the cards that make it outlined in green.
- **Betting:** Fold / Check / Call and **Bet… / Raise…**, which opens a screen of big
  preset amounts (smallest allowed, 3× before the flop, half the pot, the pot, all in)
  plus − / + to fine-tune. Every move at the table is read aloud ("Hank raises to 60.").
- **Hint** gives a suggestion with your chances ("Call: calling 40 needs 22%, and you
  have about 38% against 2 players").
- **What did I do wrong?** (or **Review my play** after a hand you didn't lose) grades
  each of your decisions: your chances at that point against the kinds of hands the
  others' betting suggested, the pot odds, and a verdict (Good / OK / Mistake) with the
  reason. It's a careful estimate, not a poker solver.
- At the end of each hand a big box shows the result: who won ("🏆 You win!" or "Hank wins"),
  the winning hand with its five cards (the winner's own outlined), any side pots, and how many
  chips you gained or lost, with Next hand, the review, and OK to look at the table.
- **Hands** lists the poker hands from best to worst with example cards.
- **🎯 Chen score** is practice for the Chen formula, a quick way to score starting hands:
  tap what you think your two cards score (−1 to 20) and it says whether you're right, with
  the score worked out step by step. "Try another hand" deals random practice hands, and a
  running tally is kept.
- After a hand, tap an opponent whose cards were shown to see their two cards big, their best
  hand, and the five cards that make it. **Why did they bet like that?** explains each of their moves this
  hand: their estimated chances, the price of a call, and whether a bet was a bluff.
- **🔢 Show the math**, on each decision in the review and in "Why did they bet like that?",
  counts exactly instead of estimating (`poker/math.js`): which of the opponent's possible
  hands beat yours now (by kind, with simple rules like "any king" or "any two clubs"), your
  outs, and your chances over every possible finish, plus the pot odds. Before the flop it
  ranks the starting hand instead, since there are too many boards to count. The computer
  players still use the quick simulation while playing.
- **📜 History** (or tap the pot) shows the betting so far this hand, street by street,
  blinds included, and the betting order for the current round with your place in it.
- Seats show D, SB and BB for the dealer button and the blinds, and under your cards it says
  where you act ("You act 3rd of 4"). How to play explains the button, the blinds and who
  goes first. When nobody raised your big blind, the button reads "Check (see the flop)".
  Your own D/SB/BB badge sits on your cards. The pot shows the bet to match, and How to play
  explains that a call matches the biggest bet, not the whole pot.
- Same speech, silent mode, message toggle, hold-to-enlarge and phone layout as the other
  card games.

The computer players (Rose, careful; Hank, likes to bluff; Mae, solid; Ozzie, bets big;
Lou, plays lots of hands) only use their own cards, the board and the betting. They
estimate their chances by dealing out hundreds of imaginary finishes.

`poker/engine.js` has the rules (hand ranking, blinds including heads-up, minimum raises,
all-ins, side pots, split pots); `poker/ai.js` the strategy and the review.

The screen (`poker/app.js`) never touches the real game. A *table* runs the game and sends
*frames*, `{ view, events }`, one per move; `poker/view.js` makes the view, which is only
what your seat may see (no deck, other players' cards only once shown, the computer
players' reasoning only for players who showed). The screen plays frames back at a
comfortable pace. `poker/table-local.js` is the offline table: the engine and the
computer players in the browser, saved in localStorage. `poker/table-remote.js` is the
table for games with friends: the same frames, from the server below. `node poker/test/view.test.js` checks that views
give nothing away, including a "swap test": two games that differ only in hidden cards
must look identical to your seat, move for move, until those cards are shown.
`node poker/test/math.test.js` checks the exact counts (including outs and agreement with a
long simulation). `node poker/test/engine.test.js` checks the hand ranking against the exact category
counts of all 2,598,960 five-card hands, seven-card hands against the best of 21,
side pots, and 7,500 random hands for chip conservation; `node poker/test/ai.test.js`
checks winning chances against known figures (aces vs a random hand: 85%), the review,
and that the computer players beat a random player.

### Poker with friends

Menu → **Play with friends**: enter your name, pick how many computer players fill the
empty seats, and tap *Start a table for friends*. You get a six-letter table code and a
*Send the invitation* button (the phone's share sheet, or a copied link). Friends open the
link (or Menu → Play with friends → enter the code), type their name and join; the person
who started the table taps *Start the game*. Up to six seats. The screen works exactly as
against the computer, except that "Why did they bet like that?" is only for computer players.

- Each move has a minute (a clock shows the last minute). If time runs out, the game checks
  for you if it can, or folds. Miss two turns in a row and you're *sitting out* (checking or
  folding at once) until you tap *I'm back*, make a move, or tap *Next hand*.
- *Next hand* deals once everyone present has tapped it, or 25 seconds after the first did.
- Reloading, or a phone going to sleep, is fine: the page reconnects and picks up your seat.
- Menu → *Leave the game with friends* goes back to your game against the computer, which
  was kept as it was. Offline play never needs the server.
- The invitation is the only key: anyone with the link can join until the game starts.
  Games are deleted 12 hours after the last move.

#### The server (`server/poker/`)

```
browser ──WebSocket──► API Gateway ──► Lambda (server/poker/handler.js) ──► DynamoDB
```

`game.js` is the game room (seats, the real table with the deck, turn deadlines), with no
AWS in it; `server.js` handles the messages (create, join, resume, start, act, next, tick,
leave) against any store; `dynamo-store.js` and `handler.js` connect it to AWS. The Lambda
runs the same `poker/engine.js`, `ai.js` and `view.js` as the browser, so a friend's
screen gets exactly the frames the offline game makes. Saving a game only succeeds if
nobody else saved since it was read (a version number), so two people pressing at once
can't corrupt it. Nothing polls: the server sends moves as they happen, and a turn's
deadline is enforced when any player's device notices it has passed and says so.
Tokens are random and only their hashes are stored.

Cost is pay-per-use with nothing running between games: DynamoDB on demand with items
that delete themselves (TTL), two weeks of logs, and API throttling (20 messages a second
across everyone). A few evenings of poker a month should cost cents.

Tests (no AWS needed): `cd server/poker && npm install && npm test` — 150 hands with three
people and two computer players checking chips, that nobody ever receives another
player's cards early, out-of-turn and bad messages, missed turns and sitting out,
simultaneous presses, reconnecting, and the Lambda handler against fake AWS services.

Trying it locally: `cd server/poker && npm run dev` (a WebSocket server on port 8787 with
the same code; `POKER_TURN_MS=6000` for short turns), serve the repo with
`python3 -m http.server 8765`, and open `http://localhost:8765/poker/?server=ws://localhost:8787`
in two browsers.

#### Deploying it

`.github/workflows/deploy-poker-server.yml` runs the tests and deploys
(`server/poker/infra/deploy.sh`: the CloudFormation stack in `infra/template.yaml`, then
the function's code) whenever server or game code changes on `main`. It signs in to AWS
with GitHub's OIDC, so no AWS keys are stored in GitHub. One-time setup:

1. With AWS credentials that can create IAM roles, from the repo:
   `server/poker/infra/setup-github-oidc.sh`. It creates the role
   `amd-apps-poker-deploy` (only `main` of this repository may use it, and only for this
   stack's resources) and prints its ARN.
2. In GitHub: Settings → Secrets and variables → Actions → **Variables**: add
   `AWS_DEPLOY_ROLE_ARN` with that ARN (a repository variable, not an environment one).
   Optionally, under the **Secrets** tab, add `POKER_ALERT_EMAIL` to get an email if the
   poker server's own AWS costs pass $5 in a month, or are forecast to (a secret, so it
   stays out of the public logs). Everything the stack makes is tagged `app=amd-apps-poker`;
   after the first deploy, switch that tag on in the AWS Billing console → Cost allocation
   tags, or the budget has nothing to count. (It can take a day for the tag to appear there.)
3. Run the workflow (Actions → Deploy poker server → Run workflow). Its summary shows the
   server's address, `wss://….execute-api.us-east-1.amazonaws.com/prod`. Put it in
   `poker/online-config.js`; until then the game says playing with friends isn't
   switched on yet.

## Cribbage

Standard two-player cribbage against the computer: six cards each, two to the dealer's
crib, the starter (a jack is 2 for his heels), pegging to 31 with go and last card,
then the hands and crib counted (fifteens, pairs, runs, flushes, nobs), first to 121.
The deal alternates; the computer deals first. Skunks (under 91) and double skunks
(under 61) are announced.

- **Big cards** (the same look as Gin Rummy, including hold-to-enlarge) and a large
  **Count** during pegging, with the cards in the current count marked You or Me.
- **Two taps** to act: choose two cards and tap Put in crib; choose a card and tap
  Play. Cards that would go over 31 are dimmed; when nothing fits, a big **Go** button
  appears.
- **Counting the hands** gets its own screen: the four cards and the starter, then each
  item with its cards ("Fifteen 4: 4♣ + 5♦ + 6♠", "A run of 4: 3♠ 4♣ 5♦ 6♠"), read aloud
  the way people count ("fifteen 2, fifteen 4, a pair makes 6…").
- **The score** sits in the top bar; tapping it opens a **pegboard**: three streets of
  40 holes per player plus the game hole, each player with a front and back peg.
- **Hint** suggests which two cards to put in the crib (with the kept hand's average
  score) and which card to play; the same speech, silent mode, message toggle and
  phone layout as Gin Rummy.

`cribbage/engine.js` is written for any number of players: the deal and the pegging
already handle 3 (five cards each, one from the deck to the crib) and 4. The screen is
two-player for now. `node cribbage/test/engine.test.js 400` checks the hand scoring
against an independent brute-force scorer on 20,000 random hands, plus known hands
(the 29), pegging cases, and full computer games for 2, 3 and 4 players (Medium beats
Easy about three games in four).

## Gin Rummy

Standard gin rummy against the computer: 10-card hands, knock with 10 or less, 25-point
gin and undercut bonuses, first to 100, with game (100), per-hand (25) and shutout
(double) bonuses. The first face-up card goes to the non-dealer, then the dealer; if both
pass, the non-dealer draws. The deal alternates. A hand with two cards left in the deck
and no knock doesn't count.

Low-vision design (same themes, sizes, font and speech settings as the word games):

- **Big, simple cards**: just a huge number and suit, no small corner marks or
  picture-card art, never overlapping.
- **Four suit colors** (spades white/black, hearts red, diamonds orange, clubs green), so
  hearts and diamonds never look alike.
- **The hand arranges itself**: with "Put my melds first" checked (the default), runs and
  sets come first in solid boxes and the loose cards follow in a dashed box, sorted by
  suit or by number; unchecked, the whole hand is sorted that way. The deadwood total is
  always shown.
- **She can arrange the loose cards herself**: drag a card to a new spot, or choose it
  and tap ◀ / ▶ beside Discard. Her order is kept as cards come and go (a new card joins
  at the end). The **⇅ Sort by…** button beside "Your hand" sorts them again in one tap,
  switching between by suit and by number.
- **Spoken table talk**: every computer move is read out ("I took your 8 of hearts. I
  threw away the jack of clubs."), and every card you tap is named along with its role.
- **Two taps to discard** (choose a card, then Discard / Knock / Gin), so a mis-tap
  can't throw the wrong card. Knock and Gin buttons appear only when allowed.
- **Hint** suggests whether to take the discard and which card to throw away, says why,
  and selects the card for you.
- **Played** lists the discard pile by suit and the cards the computer picked up, and can
  read them aloud (optional memory help).
- **Hold a card to see it big**: pressing and holding any card in the hand, or the
  discard pile, shows a large copy above the finger; letting go or starting to drag hides
  it.
- **On phones** the cards are laid out about four to a row instead of six, so each is much
  bigger; finished melds are drawn smaller so the loose cards stay large. The message box
  starts hidden there: **💬 What's happening?** shows it and reads it out (the choice is
  remembered per device). On an iPad it is shown by default.
- **Play silently** (Menu → Speech) turns all speech off. Hints, the score and the
  hand summary then appear in the message box instead, and the speech-only settings and
  buttons are hidden.
- **Layoffs and scoring are done automatically**, with a results screen showing both
  hands, laid-off cards and the running score.

### The computer opponent

`gin/engine.js` holds the rules and strategy. The computer only uses its own hand and
public information (the discard pile and what you've picked up), never your cards or the
deck order.

- **Easy**: makes its melds but plays loosely: sometimes keeps the wrong card or passes
  on a useful discard.
- **Medium**: finds its best melds, keeps pairs and near-runs whose missing cards are
  still live, takes a discard only when it completes or extends a meld (or gets it down
  to knocking range), and knocks as soon as it can.

`node gin/test/engine.test.js 2000` runs the rule tests and computer-vs-computer matches
(Medium wins about two hands in three against Easy). A stronger level that avoided
feeding the opponent was tried and played no better than Medium over thousands of hands,
so it was left out; a genuinely stronger player would need to look ahead.

### How lucky was I?

After a five-letter game, **How lucky was I?** rates each guess with the same service
as [Wordle Luck](https://github.com/ramakocherlakota/wordle-luck): for each guess it
shows how many possible words were left, how many that guess leaves on average, a
plain verdict (Lucky / About average / Unlucky, at ±0.5 bits) and the same luck score
Wordle Luck shows. It's read aloud too. Results are saved with the game.

To make every game ratable, Word Guess's five-letter answers are limited to Wordle
Luck's plausible-answer list and its allowed guesses are exactly Wordle's guess list
(copies in `tools/wordle-lists/`). The button is hidden for four-letter games and when
"accept anything" let in a word Wordle doesn't accept.

The page calls `https://luck.ramakocherlakota.net/service` from
`ramakocherlakota.github.io`, so that endpoint must send CORS headers allowing this
origin.

### Setting it up on an iPad

These steps apply to every game; each one gets its own Home Screen icon.

1. Open the game's web address in **Safari**.
2. Tap the **Share** button (square with an up arrow), then **Add to Home Screen**.
3. Open it from the new icon. It runs full-screen like a regular app,
   works without internet, and its saved progress is protected from Safari's
   automatic cleanup of website data.

Voices: the games can only use the voices Safari offers to websites, which they list
under **Menu → Voice**. Downloaded "Enhanced" or "Premium" voices (**Settings →
Accessibility → Read & Speak → Voices → English**; called "Spoken Content" on older
iPadOS) are often *not* offered to web pages, so they may not appear; if one does, the
games pick it automatically. Restarting the iPad after downloading a voice sometimes
helps. Also check that the iPad isn't in silent mode if no speech is heard.

If she uses **VoiceOver**, the game's own speech will overlap with it; turn off
"Say each letter I tap" and "Read results aloud" in the Menu and let VoiceOver read
instead (all buttons and tiles have spoken labels).

### Hosting

The site is plain static files, published by GitHub Pages ("Deploy from a branch",
`main`, root folder) automatically on every push to `main`. It is at
https://ramakocherlakota.github.io/amd-apps/. The `.nojekyll` file tells GitHub to
serve the files as-is.

To try it locally: `python3 -m http.server` in the repo root, then open
http://localhost:8000/word-guess/.

### Word lists

`word-guess/words.js` is generated by `tools/build_words.py`. Answers are about
1,400 five-letter and 1,050 four-letter common, familiar words (no names, slang, rude
or grim words; see `tools/blocklist.txt`). Any real dictionary word is accepted as
a guess. To ban a word from being an answer, add it to the blocklist and rerun the
script.
