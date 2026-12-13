// Only selected local files and authenticated app tools can supply image bytes.
function imageCandidate(file) {
  return /\.(png|jpe?g|gif|webp|avif)$/i.test(file.name) || /^image\/(png|jpeg|gif|webp|avif)$/i.test(file.mime || file.type);
}
const visiblePictures = new IntersectionObserver(entries => {
  for (const {target,isIntersecting} of entries) if (isIntersecting) {
    visiblePictures.unobserve(target);
    target.load();
  }
}, {rootMargin:'160px'});
customElements.define('dp-picture', class extends HTMLElement {
  connectedCallback() { visiblePictures.observe(this); }
  disconnectedCallback() {
    visiblePictures.unobserve(this);
    this.epoch = (this.epoch || 0) + 1;
    this.gallery?.close();
    this.replaceChildren();
  }
  async load() {
    const epoch=this.epoch || 0;
    const current=()=>this.isConnected && epoch===(this.epoch || 0);
    try {
      const source=await this.source();
      if (!current() || !/^data:image\/(png|jpeg|gif|webp|avif);base64,/.test(source)) return;
      const image=el('img');
      image.alt=this.caption; image.src=source;
      await image.decode();
      if (!current()) return;
      const expand=control('Увеличить '+this.caption,'external',()=>{
        const {box,body}=dialog(this.caption);
        this.gallery=box; box.classList.add('dt-gallery');
        body.append(image.cloneNode());
        box.onclick=e=>{if(e.target===box)box.close()};
      });
      expand.replaceChildren(image);
      this.replaceChildren(expand);
    } catch { if (current()) this.hidden=true; }
  }
});
function inlinePicture(caption,source) {
  const node=el('dp-picture');
  node.caption=caption;node.source=source;
  return node;
}
function dataUrl(file) {
  return new Promise((resolve,reject)=>{
    const reader=new FileReader();
    reader.onload=()=>resolve(reader.result);
    reader.onerror=()=>reject(Error('Не удалось прочитать файл.'));
    reader.readAsDataURL(file);
  });
}
function pickedAttachments(label, initialCount=0, onChange) {
  const input=el('input');input.type='file';input.multiple=true;input.hidden=true;
  input.setAttribute('aria-label',label);
  const attach=control(label,'clip',()=>input.click(),'dt-attach');
  const list=el('div',null,'dt-picks'),notice=el('small');notice.setAttribute('role','status');
  let files=[];
  function draw() {
    list.replaceChildren();
    for(const file of files) {
      const remove=control('Убрать '+file.name,'close',()=>{files=files.filter(f=>f!==file);draw();onChange?.()});
      const item=group('div','dt-pick',group('div','row',el('span',file.name),remove));
      if(imageCandidate(file)) item.append(inlinePicture(file.name,async()=>{
        const mime=rasterType(new Uint8Array(await file.slice(0,16).arrayBuffer()));
        if(!mime)throw Error();
        return dataUrl(file.slice(0,file.size,mime));
      }));
      list.append(item);
    }
  }
  function add(selected) {
    const next=[...files,...selected];notice.textContent='';
    if(next.length+(typeof initialCount==='function'?initialCount():initialCount)>8 || next.reduce((n,f)=>n+f.size,0)>16*1024*1024) {
      notice.textContent='Можно прикрепить до восьми файлов общим размером до 16 МБ.';return;
    }
    files=next;draw();onChange?.();
  }
  input.onchange=()=>{add(input.files);input.value=''};
  function acceptDrops(field) {
    // A file drag can also carry text/plain containing its local path.
    for(const type of ['dragover','drop'])field.addEventListener(type,event=>{
      const transfer=event.dataTransfer;
      if(!transfer || (!transfer.types.includes('Files') && !transfer.files.length))return;
      event.preventDefault();
      event.stopPropagation();
      if(type==='dragover'){transfer.dropEffect='copy';return}
      if(!transfer.files.length){notice.textContent='Не удалось прочитать файл. Выберите его через скрепку.';return}
      add(transfer.files);
    });
  }
  return {node:group('div','dt-pick-group',input,attach,notice,list),acceptDrops,get files(){return files},clear(){files=[];notice.textContent='';draw();onChange?.()},
    async encoded(){return Promise.all(files.map(async file=>({name:file.name,mime:file.type || 'application/octet-stream',data:(await dataUrl(file)).split(',')[1]})))}};
}
