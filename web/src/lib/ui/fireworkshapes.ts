// Pictures some of the New Year look's fireworks open into (shapeAt in fireworks.ts), each drawn in a
// 100 × 100 box: the paths are painted in order, and a spark takes the colour under it. Bold and few
// lines, as a firework has some twenty sparks across.

export interface Part {
  d: string;
  color: string;
  /** a line of sparks instead of a filled shape; a new M in it would be joined to the rest */
  line?: true;
}

const GLASS = "#cfe8ff";
const FOAM = "#fff6e0";
const GOAT = "M32 99.3C32.6 98 34.1 94.1 35.6 91.5C37 88.9 39.1 86 40.6 83.6C42.1 81.3 44.2 79.3 44.7 77.5C45.3 75.6 45.1 75 44 72.4C42.8 69.9 39.3 65.7 37.8 62.4C36.3 59 35.6 55 34.7 52.3C33.8 49.6 32.8 47.1 32.4 46.1C30.9 46.2 26.4 47 23.2 46.5C20.1 46 16.2 44.6 13.7 43.1C11.2 41.5 9.1 38.9 8.1 37.2C7.1 35.4 7.1 33.6 7.8 32.7C8.4 31.7 9.9 31.4 12 31.6C14.1 31.7 17.5 33 20.4 33.5C23.3 33.9 27.9 34.2 29.4 34.4C29.8 33.4 30.2 30.3 31.6 28.8C33 27.2 36.8 25.5 37.8 24.8C37.5 23.7 36.9 20.1 36.1 18.1C35.3 16.2 33.4 14.2 33.1 13.1C32.8 12 33.2 11.5 34.4 11.5C35.7 11.5 38.7 11.9 40.6 12.9C42.5 13.8 44.4 15.5 45.6 17C46.9 18.5 47.7 21.2 48.1 22C48.6 20.6 50 16.3 51.2 13.6C52.5 10.9 54.2 7.5 55.5 5.8C56.8 4.1 58 3.6 58.9 3.7C59.7 3.8 60.4 4.8 60.8 6.4C61.1 7.9 60.9 10.7 60.8 13.1C60.7 15.5 60.3 19.4 60.2 20.7C61.3 20.9 64.9 21.2 66.9 22C69 22.9 71.6 25 72.5 25.6C73.8 24.9 77.7 22.8 80.4 21.5C83 20.1 86.1 18.2 88.2 17.6C90.3 16.9 91.9 16.9 92.9 17.6C93.9 18.2 94.7 19.6 94.5 21.5C94.2 23.3 93.2 26.6 91.6 28.8C90 30.9 87.7 32.9 84.8 34.4C81.9 35.8 76 36.8 74.2 37.3C74.5 39.2 75.6 45.1 75.9 48.9C76.2 52.7 76.5 57.3 76.1 60.1C75.7 62.9 73.9 63 73.6 65.7C73.4 68.4 73.8 72.5 74.5 76.4C75.3 80.2 76.9 84.9 78.1 88.7C79.4 92.5 81.4 97.5 82 99.3";

export const SHAPES = {
  // Bläkkiskili of the site's picture (web/static/icon-512.png), traced: its white edge, short horns, pale
  // nose, amber eyes and smile
  goat: [
    { d: GOAT, color: "#45416a" },
    { d: "M37.6 25.2C37.3 24 36.7 20.1 36.1 18.1C35.5 16.1 33.1 13.8 33.9 13.1C34.6 12.3 38.7 12.8 40.6 13.6C42.5 14.5 44.1 16.6 45.1 18.1C46.1 19.6 46.3 21.9 46.5 22.6z", color: "#f0dcb4" },
    { d: "M50.3 21.5C50.6 20.3 50.9 16.6 51.8 14.2C52.7 11.8 54.5 8.5 55.7 6.9C56.9 5.3 58.4 3.7 59.1 4.7C59.8 5.7 59.9 10.4 60 13.1C60.1 15.8 59.7 19.6 59.6 20.9z", color: "#f0dcb4" },
    { d: GOAT, color: "#ffffff", line: true },
    { d: "M36.9 40.9C37.2 41.2 38.4 42 38.9 42.8C39.4 43.5 39.7 44.9 39.8 45.3", color: "#ffb02e", line: true },
    { d: "M65.8 36.8C66.2 36.4 67.1 34.7 68 34.4C68.9 34.1 70.7 34.9 71.2 35", color: "#ffb02e", line: true },
    { d: "M52.6 43.3C52.7 44.1 53.1 46.2 53.3 47.8C53.5 49.4 53.7 52 53.8 52.8", color: "#a9a5c6", line: true },
    { d: "M49.6 58.8C49.9 59.2 51 60.7 51.8 61.5C52.6 62.2 53.6 63.5 54.6 63.5C55.6 63.4 56.7 62.1 57.5 61.2C58.3 60.3 59.2 58.6 59.5 58.1", color: "#d5d1ea", line: true },
    { d: "M45.9 69.1C46.6 69.8 48.4 72.3 50.1 73.2C51.9 74.2 54.2 74.7 56.3 74.7C58.3 74.6 60.5 74 62.4 72.9C64.4 71.7 66.9 68.6 67.8 67.7", color: "#d5d1ea", line: true },
  ],
  bottle: [
    { d: "M43 4h14v24c0 9 11 12 11 25v38c0 4-2 6-6 6H38c-4 0-6-2-6-6V53c0-13 11-16 11-25z", color: "#4fd08a" },
    { d: "M42 3h16v9H42z", color: "#ffc94d" },
    { d: "M32 58h36v22H32z", color: FOAM },
  ],
  can: [
    { d: "M34 6h32l6 9v70l-6 9H34l-6-9V15z", color: "#ff5a4d" },
    { d: "M34 5h32l5 8H29z", color: GLASS },
    { d: "M29 87h42l-5 8H34z", color: GLASS },
    { d: "M28 40h44v18H28z", color: "#ffffff" },
  ],
  pint: [
    { d: "M26 28h44l-3 66H29z", color: "#ffb52e" },
    { d: "M70 40h8c8 0 11 5 11 12v12c0 8-5 12-12 12h-8", color: GLASS, line: true },
    { d: "M22 30c-6-10 2-18 10-16c4-9 16-10 21-3c8-5 19 1 18 9c3 4 2 8 0 10z", color: FOAM },
  ],
  wine: [
    { d: "M27 6h46c3 26-3 46-23 46S24 32 27 6z", color: GLASS, line: true },
    { d: "M28 24h44c-1 16-7 26-22 26S29 40 28 24z", color: "#ff4d6d" },
    { d: "M50 52v40", color: GLASS, line: true },
    { d: "M32 94h36", color: GLASS, line: true },
  ],
  flute: [
    { d: "M37 5h26c2 30 0 52-13 56C37 57 35 35 37 5z", color: GLASS, line: true },
    { d: "M38 20h24c0 22-3 36-12 39C41 56 38 42 38 20z", color: "#ffd76a" },
    { d: "M50 60v32", color: GLASS, line: true },
    { d: "M34 94h32", color: GLASS, line: true },
  ],
} satisfies Record<string, Part[]>;

export type Shape = keyof typeof SHAPES;
export const SHAPE_NAMES = Object.keys(SHAPES) as Shape[];
