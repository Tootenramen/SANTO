import os, re, sys
os.chdir(sys.argv[1])


def rd(p):
    return open(p, encoding='utf-8', newline='').read()


def wr(p, t):
    open(p, 'w', encoding='utf-8', newline='').write(t)


p = 'server/config.ts'
t = rd(p)
a = "const slug = (p: string) =>"
b = """/** A stable port per project (4720-4799), so several OTTO projects on one machine do not fight over one address.
 *  `port` in config.json pins it. The server prints the URL it chose and writes it to Saved/otto_mission_control_url.txt. */
function defaultPort(root: string): number {
  let h = 0;
  for (const ch of root.toLowerCase().replace(/[\\\\/]+$/, '')) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return 4720 + (h % 80);
}
const slug = (p: string) =>"""
if a in t and "defaultPort" not in t:
    t = t.replace(a, b, 1)
else:
    print("  (defaultPort already present or anchor missing)")
t = t.replace("port: z.number().int().min(1024).max(65535).default(4719),", "port: z.number().int().min(1024).max(65535).default(defaultPort(ROOT)),")
wr(p, t)

# announce the URL where tools can find it
p = 'server/main.ts'
t = rd(p)
a = "    log.info(`Mission Control listening on http://127.0.0.1:${port}`);"
b = a + """
    try { mkdirSync(join(config.project.root, 'Saved'), { recursive: true }); writeFileSync(join(config.project.root, 'Saved', 'otto_mission_control_url.txt'), `http://127.0.0.1:${port}/\\n`); } catch { /* the project may be read-only: the log line above is the record */ }"""
if a in t and 'otto_mission_control_url' not in t:
    t = t.replace(a, b, 1)
else:
    print("  (url file already present or anchor missing)")
wr(p, t)
print("port patch done")
for q in ('server/config.ts', 'server/main.ts'):
    print(q, 'imports:', re.findall(r"import \{[^}]*\} from 'node:fs';", rd(q))[:1])
