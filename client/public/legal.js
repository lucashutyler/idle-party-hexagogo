// The address is scrambled so scrapers don't harvest it; landing/index.html holds the same one.
(function () {
  var key = [7,13,3,19,11,5,17,2,23,9,14,6,21,8,4,16,10,1,20,12,15];
  var scrambled = [96,108,110,118,75,108,117,110,114,121,111,116,97,113,118,96,109,47,119,99,98];
  var address = scrambled.map(function (v, i) { return String.fromCharCode(v ^ key[i]); }).join('');
  document.querySelectorAll('[data-contact]').forEach(function (el) {
    var link = document.createElement('a');
    link.href = 'mailto:' + address;
    link.textContent = address;
    el.append(' at ', link);
  });
})();
