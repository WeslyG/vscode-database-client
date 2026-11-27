/**
 * A pasted connection string fills in the form fields. The parsing was inline in a watcher,
 * which made it impossible to test without mounting the component: every regex was checked
 * by hand against a live server.
 *
 * The rules are the ones the watcher used: strip the srv prefix of mongodb+srv://, then the
 * user, the password, the host and the port, each time removing what was consumed.
 */
export function parseConnectionUrl(url) {
  const parsed = {};
  let rest = String(url || "");

  const srvRegex = /(?<=mongodb\+).+?(?=:\/\/)/;
  const srv = rest.match(srvRegex);
  if (srv) {
    parsed.srv = true;
    rest = rest.replace(srvRegex, "");
  }

  const userRegex = /(?<=\/\/).+?(?=:)/;
  const user = rest.match(userRegex);
  if (user) {
    parsed.user = user[0];
    rest = rest.replace(userRegex, "");
  }

  const passwordRegex = /(?<=\/\/:).+?(?=@)/;
  const password = rest.match(passwordRegex);
  if (password) {
    parsed.password = password[0];
    rest = rest.replace(passwordRegex, "");
  }

  const hostRegex = /(?<=@).+?(?=[:/])/;
  const host = rest.match(hostRegex);
  if (host) {
    parsed.host = host[0];
    rest = rest.replace(hostRegex, "");
  }

  if (!parsed.srv) {
    const portRegex = /(?<=:).\d+/;
    const port = rest.match(portRegex);
    if (port) {
      parsed.port = port[0];
      rest = rest.replace(portRegex, "");
    }
  }

  return parsed;
}
