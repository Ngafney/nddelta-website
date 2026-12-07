/**
 * A starter deck of Fermi questions. Each becomes an asset that settles at the
 * answer, in dollars a unit, so the numbers are kept to a tradable size (the
 * unit does the scaling). The answer only ever goes to the host, who can
 * change it before settling: these are round reference figures, not gospel.
 */
export const FERMI = [
  { name: "EVEREST", q: "Height of Mount Everest, in meters", a: 8849 },
  { name: "MOON", q: "Average distance from the Earth to the Moon, in thousands of kilometers", a: 384 },
  { name: "BONES", q: "Number of bones in an adult human body", a: 206 },
  { name: "SOUND", q: "Speed of sound in air at sea level, in meters per second", a: 343 },
  { name: "MARATHON", q: "Length of a marathon, in kilometers (rounded)", a: 42 },
  { name: "PIANO", q: "Number of keys on a standard piano", a: 88 },
  { name: "ELEMENTS", q: "Number of elements in the periodic table", a: 118 },
  { name: "LIGHT", q: "Speed of light, in thousands of kilometers per second (rounded)", a: 300 },
  { name: "SUNLIGHT", q: "Time for sunlight to reach the Earth, in seconds (rounded)", a: 499 },
  { name: "EARTH", q: "Circumference of the Earth at the equator, in thousands of kilometers (rounded)", a: 40 },
  { name: "DIAMETER", q: "Diameter of the Earth, in kilometers (rounded to the nearest hundred)", a: 12700 },
  { name: "BOIL", q: "Boiling point of water at sea level, in degrees Fahrenheit", a: 212 },
  { name: "NATIONS", q: "Number of countries that are members of the United Nations", a: 193 },
  { name: "SUM50", q: "Sum of the numbers 1 through 50", a: 1275 },
  { name: "CARDS", q: "Number of ways to choose 2 cards from a 52-card deck", a: 1326 },
  { name: "SECONDS", q: "Number of seconds in a day, in thousands (rounded)", a: 86 },
  { name: "MINUTES", q: "Number of minutes in a week", a: 10080 },
  { name: "HOURS", q: "Number of hours in a year (365 days)", a: 8760 },
  { name: "CHESS", q: "Number of squares of all sizes on a chessboard (1x1 up to 8x8)", a: 204 },
  { name: "TWO20", q: "2 to the power of 20, in thousands (rounded)", a: 1049 },
  { name: "FACT7", q: "7 factorial", a: 5040 },
  { name: "PRIMES", q: "Number of prime numbers below 1,000", a: 168 },
  { name: "DICE", q: "Number of ways three dice can land (ordered)", a: 216 },
  { name: "EIFFEL", q: "Height of the Eiffel Tower, in meters (to the tip, rounded)", a: 330 },
  { name: "OLYMPIC", q: "Length of an Olympic swimming pool, in meters", a: 50 },
  { name: "HEART", q: "Typical human heartbeats in one day at 70 beats a minute, in thousands (rounded)", a: 101 },
  { name: "MILE", q: "Number of feet in a mile", a: 5280 },
  { name: "ABSOLUTE", q: "Absolute zero in degrees Celsius, as a positive number (rounded)", a: 273 },
  { name: "WEEKS", q: "Number of weeks in 10 years (rounded)", a: 522 },
  { name: "FIB20", q: "The 20th Fibonacci number (starting 1, 1, 2, 3, ...)", a: 6765 },
];

/** Random draws the server makes and keeps hidden until settlement. */
export const DRAWS = {
  d6x2: { label: "Sum of 2 dice", note: "Settles at the sum of two fair six-sided dice.", roll: (r) => die(r) + die(r) },
  d6x10: { label: "Sum of 10 dice", note: "Settles at the sum of ten fair six-sided dice.", roll: (r) => sum(10, () => die(r)) },
  u100: { label: "Number from 1 to 100", note: "Settles at a whole number drawn evenly from 1 to 100.", roll: (r) => 1 + Math.floor(r() * 100) },
  coins20: { label: "Heads in 20 coin flips", note: "Settles at the number of heads in 20 fair coin flips.", roll: (r) => sum(20, () => (r() < 0.5 ? 1 : 0)) },
  cards3: { label: "Sum of 3 cards", note: "Settles at the sum of three cards dealt from one deck (ace = 1, jack = 11, queen = 12, king = 13).", roll: (r) => cards(r, 3) },
};

const die = (r) => 1 + Math.floor(r() * 6);
const sum = (n, f) => {
  let s = 0;
  for (let i = 0; i < n; i++) s += f();
  return s;
};
function cards(r, n) {
  const deck = [];
  for (let v = 1; v <= 13; v++) for (let s = 0; s < 4; s++) deck.push(v);
  let total = 0;
  for (let i = 0; i < n; i++) total += deck.splice(Math.floor(r() * deck.length), 1)[0];
  return total;
}
