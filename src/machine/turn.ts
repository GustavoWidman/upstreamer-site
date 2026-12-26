/** Column by column. */
export type Turn = Float32Array;

/** The way a view is turned: first about the upright axis, then nodding, then rolling. */
export function turnOf(yaw: number, pitch: number, roll = 0): Turn {
  const [ca, sa] = [Math.cos(yaw), Math.sin(yaw)];
  const [cb, sb] = [Math.cos(pitch), Math.sin(pitch)];
  const [cc, sc] = [Math.cos(roll), Math.sin(roll)];
  const turn = new Float32Array(9);
  [
    [ca, sa * sb, -sa * cb],
    [0, cb, sb],
    [sa, -ca * sb, ca * cb],
  ].forEach(([x, y, z], k) => turn.set([cc * x - sc * y, sc * x + cc * y, z], k * 3));
  return turn;
}
