// When the site updates, a page that was mid-load can ask for a script that no longer exists.
// Nothing on the page works after that, not even an error message, so this runs inline before
// any other script and reloads once to pick up the new version. The timestamp stops a loop if
// the file is truly gone, and an offline phone is left alone.
export const RELOAD_ONCE = `(function(){
addEventListener('error',function(e){
var t=e.target,u=t&&(t.src||t.href);
if(!u||String(u).indexOf('/_next/static/')<0||!/^(SCRIPT|LINK)$/.test(t.tagName)||navigator.onLine===false)return;
try{
var k='hermes.reloadedAt',last=+sessionStorage.getItem(k)||0;
if(Date.now()-last<60000)return;
sessionStorage.setItem(k,String(Date.now()));
}catch(_){return}
location.reload();
},true);
})();`;
