export const escapeHtml = (v: string) => v.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

/** The look shared by the plain information pages. */
export function page(title: string, body: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} - AI Recipe Generator</title>
<style>
  body { margin: 0; background: #08080C; color: #D9D9E3; font: 16px/1.6 system-ui, sans-serif; }
  main { max-width: 720px; margin: 0 auto; padding: 40px 20px 64px; }
  h1 { color: #fff; font-size: 30px; line-height: 1.2; margin: 0 0 8px; }
  h2 { color: #fff; font-size: 19px; margin: 32px 0 8px; }
  a { color: #C9BBFF; }
  li { margin: 6px 0; }
  .date { color: #A3A3B8; margin: 0 0 24px; }
</style>
</head>
<body><main>
<h1>${title}</h1>
${body}</main></body>
</html>`;
}
