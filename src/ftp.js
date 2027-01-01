// Just enough anonymous FTP (passive mode) to list a folder and read text files over one session.
import net from "node:net";

export async function ftpSession(host, ms = 7000) {
  const control = net.connect(21, host);
  control.setEncoding("utf8");
  let buffer = "", waiting = null, failed = null;
  const stop = (e) => { failed = e; waiting?.reject(e); control.destroy(); };
  const timer = setTimeout(() => stop(new Error(`${host} timed out`)), ms);
  // A reply ends on a line that starts with the code and a space.
  const pump = () => {
    const m = waiting && buffer.match(/^(\d{3}) [^\n]*\n/m);
    if (!m) return;
    const text = buffer.slice(0, m.index + m[0].length);
    buffer = buffer.slice(text.length);
    const w = waiting; waiting = null;
    w.resolve({ code: Number(m[1]), text });
  };
  control.on("data", (d) => { buffer += d; pump(); });
  control.on("error", stop);
  const reply = () => new Promise((resolve, reject) => { if (failed) return reject(failed); waiting = { resolve, reject }; pump(); });
  const send = async (command, expect) => {
    if (command) control.write(`${command}\r\n`);
    const r = await reply();
    if (expect && Math.floor(r.code / 100) !== expect) throw new Error(`${host}: ${r.text.trim()}`);
    return r;
  };
  const transfer = async (command) => {
    const pasv = await send("PASV", 2);
    const n = pasv.text.match(/\((\d+),(\d+),(\d+),(\d+),(\d+),(\d+)\)/).slice(1).map(Number);
    const data = net.connect(n[4] * 256 + n[5], host);
    const chunks = [];
    const done = new Promise((resolve, reject) => { data.on("data", (c) => chunks.push(c)); data.on("end", resolve); data.on("error", reject); });
    done.catch(() => {});
    await send(command, 1);
    await done;
    await send(null, 2);
    return Buffer.concat(chunks).toString("utf8");
  };
  const close = () => { clearTimeout(timer); control.end("QUIT\r\n"); };
  try {
    await send(null, 2);
    await send("USER anonymous", 3);
    await send("PASS guest", 2);
    await send("TYPE I", 2);
  } catch (e) { close(); throw e; }
  return { list: async (dir) => (await transfer(`NLST ${dir}`)).split(/\r?\n/).filter(Boolean), read: (path) => transfer(`RETR ${path}`), close };
}
