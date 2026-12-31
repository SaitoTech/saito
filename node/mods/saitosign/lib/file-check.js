// "Check a signed PDF": is this the exact file SaitoSign made, byte for byte?
// The ID printed on a PDF can be copied onto another one, so it proves nothing
// about the file it is printed on. The file's own SHA-256 does. The server
// notes it for every finished PDF it makes, and only after the record has
// passed verifyChainProof with this server's key: everything printed comes
// from what that seal covers.
const HASH = /^[0-9a-f]{64}$/;
const PARTS = {
  document: 'signed document',
  certificate: 'certificate',
  both: 'signed document with its certificate'
};

async function rememberFiles(mod, proofId, files) {
  for (const file of files || []) {
    await mod.database.saveFile({ file_hash: file.hash, proof_id: proofId, part: file.part });
  }
}

// `id` is the blockchain ID whose page the file was checked on, if any.
async function checkFile(mod, hash, id = '') {
  const wanted = String(hash || '').toLowerCase();
  const file = HASH.test(wanted) ? await mod.database.readFile(wanted) : null;
  if (!file) return { match: false };
  const proof = await mod.database.readProof(file.proof_id);
  if (!proof) return { match: false };
  return {
    match: true,
    part: PARTS[file.part] || PARTS.document,
    id: proof.proof_id,
    same: !id || proof.proof_id === String(id).toLowerCase(),
    recorded: Number(proof.block_id) > 0
  };
}

// The PDF is read in the visitor's browser; only its SHA-256 is sent.
function checkerHTML(slug, id = '') {
  return `<section class="check" id="check">
      <label for="file" id="drop"><strong>Drop the PDF here</strong><span>or click to choose it</span></label>
      <input type="file" id="file" accept="application/pdf,.pdf">
      <p class="small">The PDF stays on your device. Only its fingerprint is sent to be compared.</p>
      <div id="answer" role="status" aria-live="polite"></div>
    </section>
<script>(function(){
var drop=document.getElementById('drop'),input=document.getElementById('file'),answer=document.getElementById('answer'),turn=0;
function say(kind,title,lines,link){answer.className=kind;answer.textContent='';var h=document.createElement('h3');h.textContent=title;answer.appendChild(h);
lines.forEach(function(t){var p=document.createElement('p');p.textContent=t;answer.appendChild(p)});
if(link){var a=document.createElement('a');a.href=link;a.textContent='See its blockchain record';answer.appendChild(a)}}
async function check(file){if(!file)return;var mine=++turn;say('wait','Checking...',[file.name]);
try{var bytes=await file.arrayBuffer();
var start=new TextDecoder('latin1').decode(new Uint8Array(bytes.slice(0,1024)));
if(start.slice(0,2)==='PK'){if(mine===turn)say('note','This is a ZIP file',['Open it first, then drop in the PDF you want to check.']);return}
if(start.indexOf('%PDF')<0){if(mine===turn)say('note','This is not a PDF',['Choose the signed PDF.']);return}
if(!window.crypto||!crypto.subtle)throw new Error('no crypto');
var digest=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
var hash=Array.prototype.map.call(digest,function(b){return('0'+b.toString(16)).slice(-2)}).join('');
var reply=await fetch('/${slug}/check/'+hash+'${id ? `?id=${id}` : ''}',{cache:'no-store'});
if(!reply.ok)throw new Error('server');var r=await reply.json();if(mine!==turn)return;
if(r.match&&r.same)say('good','Genuine. Nothing has been changed.',['This is the exact '+r.part+' that SaitoSign made after everyone signed.'].concat(r.recorded?[]:['Its blockchain entry has been sent and is waiting for a block.']),${id ? "''" : "'/" + slug + "/proof/'+r.id"});
else if(r.match)say('note','Genuine, from a different signing',['This is an exact file SaitoSign made after everyone signed, but it has its own blockchain ID, not the one on this page.','That is normal when a document was changed and signed again, as with a counter-offer. The latest signing is the one to go by.'],'/${slug}/proof/'+r.id);
else say('bad','Not the original signed file',['This PDF is not exactly as SaitoSign made it, or SaitoSign did not make it. SaitoSign signatures on it belong to the version before any change.','Was it changed on purpose? That is normal with a counter-offer, for example when a price is struck out and initialed in another program. Make sure everyone affected has signed or initialed the change, and check the latest signing with the service that was used for it.','If you were not expecting a change, do not rely on this PDF. Ask for the original file, exactly as it was downloaded from SaitoSign.']);
}catch(e){if(mine===turn)say('note','The check did not work',['This does not say anything about your PDF. Please try again in a minute, or use another browser.'])}}
input.addEventListener('change',function(){check(input.files[0]);input.value=''});
['dragover','drop'].forEach(function(n){window.addEventListener(n,function(e){e.preventDefault()})});
drop.addEventListener('dragover',function(){drop.className='over'});drop.addEventListener('dragleave',function(){drop.className=''});
window.addEventListener('drop',function(e){drop.className='';check(e.dataTransfer&&e.dataTransfer.files[0])});
})()</script>`;
}

module.exports = { rememberFiles, checkFile, checkerHTML };
