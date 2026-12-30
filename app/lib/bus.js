'use strict';
// Any module can say that something changed. The server passes it on to open windows.
let run = () => {};
module.exports = { changed: () => run(), listen: (fn) => { run = fn; } };
