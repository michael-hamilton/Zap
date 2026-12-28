// t goes up by one, 8000 times a second. Whatever you return is the sound.
// Change a number and listen. The music carries on from the same place.

const melody = [1, 1.2, 1.5, 1.8, 1.5, 1.2, 1, 0.9];

bytebeat((t) => {
  const note = melody[(t >> 11) & 7];
  const lead = (t * note * 2) & 63;
  const bass = (t * melody[(t >> 14) & 3] / 2) & 63;
  const echo = (t * note * 3 & t >> 7) & 31;
  const kick = (60000 / ((t & 4095) + 40)) & 48;
  return lead + bass + echo + kick;
});
