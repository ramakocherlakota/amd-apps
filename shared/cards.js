/* Playing-card basics shared by the card games. No DOM; also runs under Node.
   A card is a number 0-51: suit = floor(card / 13) (spades, hearts, diamonds, clubs),
   rank = card % 13 (0 = ace ... 12 = king). */
(function (root) {
  "use strict";

  const SUITS = ["spades", "hearts", "diamonds", "clubs"];
  const SUIT_SYMBOLS = ["♠", "♥", "♦", "♣"];
  const RANK_LABELS = ["A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"];
  const RANK_NAMES = ["ace", "2", "3", "4", "5", "6", "7", "8", "9", "10", "jack", "queen", "king"];
  const RANK_PLURALS = ["aces", "2s", "3s", "4s", "5s", "6s", "7s", "8s", "9s", "10s", "jacks", "queens", "kings"];
  // Asks iOS to draw a suit symbol as text rather than as an emoji.
  const VS = "︎";

  const suit = (c) => Math.floor(c / 13);
  const rank = (c) => c % 13;

  function capital(word) { return word[0].toUpperCase() + word.slice(1); }

  // "Ace of spades", "7 of hearts", "Queen of clubs"
  function cardName(c) {
    const r = RANK_NAMES[rank(c)];
    return (rank(c) === 0 || rank(c) > 9 ? capital(r) : r) + " of " + SUITS[suit(c)];
  }
  // "7♥" for screen text
  function shortName(c) { return RANK_LABELS[rank(c)] + SUIT_SYMBOLS[suit(c)] + VS; }

  function bySuit(a, b) { return suit(a) - suit(b) || rank(a) - rank(b); }
  function byRank(a, b) { return rank(a) - rank(b) || suit(a) - suit(b); }

  function shuffled(random) {
    const rnd = random || Math.random;
    const d = [];
    for (let i = 0; i < 52; i++) d.push(i);
    for (let i = d.length - 1; i > 0; i--) {
      const j = Math.floor(rnd() * (i + 1));
      [d[i], d[j]] = [d[j], d[i]];
    }
    return d;
  }

  // "a", "a and b", "a, b and c"
  function list(items) {
    if (items.length <= 1) return items.join("");
    return items.slice(0, -1).join(", ") + " and " + items[items.length - 1];
  }
  function plural(n, word) { return `${n} ${word}${n === 1 ? "" : "s"}`; }

  // Turn card labels like "J♠" in screen text into spoken names ("Jack of spades").
  function speakable(text) {
    return String(text).replace(/(10|[2-9AJQK])([♠♥♦♣])︎?/g,
      (m, r, s) => cardName(SUIT_SYMBOLS.indexOf(s) * 13 + RANK_LABELS.indexOf(r)));
  }

  const api = {
    SUITS, SUIT_SYMBOLS, RANK_LABELS, RANK_NAMES, RANK_PLURALS, VS,
    suit, rank, cardName, shortName, bySuit, byRank, shuffled, list, plural, speakable,
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.Cards = api;
})(this);
