// The four insignia (visual stage V4), 5 × 5 pixels, worn as a small pin on the shoulder cape: '#' is the pin, '.' shows
// the cape.
//
// Chosen by measurement (see the V4a report and courierArt.test.ts): every pair must differ in at least 6 pixels and
// at least 20% of the grid. Filled shapes failed: a filled circle and a filled square differ only in their 4 corner
// pixels. The circle is therefore a ring, which also keeps it a circle at 1×. A filled 5 × 5 diamond read as a plus
// sign, so the diamond is an outline too.
export const INSIGNIA_SIZE = 5

export const INSIGNIA = {
  circle: ['.###.', '#...#', '#...#', '#...#', '.###.'],
  square: ['#####', '#####', '#####', '#####', '#####'],
  diamond: ['..#..', '.#.#.', '#...#', '.#.#.', '..#..'],
  triangle: ['..#..', '.###.', '.###.', '#####', '#####'],
}
