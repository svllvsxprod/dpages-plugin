// The host owns the network. Recovery only performs authenticated reads; a failed
// user action is never retained, queued or submitted by this controller.
const connection = (() => {
  const panel = $('#connection'), status = panel.querySelector('[role=status]');
  const clock = panel.querySelector('[role=timer]'), button = panel.querySelector('button');
  const delays = [2,5,10,15];
  let lost = false, attempt = 0, deadline = 0, timer, tick, pendingCheck, epoch = 0, lastCheck = 0;
  let initialized = false, wasAway = false, issue = 0;
  function cancelTimers() { clearTimeout(timer);clearInterval(tick);deadline=0; }
  function placePanel() {
    const dialog = [...document.querySelectorAll('dialog[open]')].at(-1);
    if(dialog && panel.parentNode!==dialog) dialog.prepend(panel);
    if(!dialog && panel.previousElementSibling!==document.querySelector('header.top')) document.querySelector('header.top').after(panel);
  }
  const observer = new MutationObserver(()=>{if(lost)placePanel()});
  observer.observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['open']});
  function display(checking=false) {
    if(!lost)return;
    placePanel();panel.hidden=false;
    const label=checking?'Проверяем связь…':'Нет связи с сервером';
    if(status.textContent!==label)status.textContent=label;
    clock.textContent=!checking&&deadline?'Повтор через '+Math.max(0,Math.ceil((deadline-Date.now())/1000))+' с':'';
    button.disabled=checking;
  }
  function reset() {
    ++epoch;cancelTimers();lost=false;attempt=0;panel.hidden=true;
    if(panel.parentNode!==document.body)document.querySelector('header.top').after(panel);
  }
  function schedule() {
    cancelTimers();
    if(document.hidden){display();return}
    const delay=delays[Math.min(attempt,delays.length-1)]*1000;
    deadline=Date.now()+delay;
    timer=setTimeout(()=>refresh(),delay); tick=setInterval(()=>display(),1000);display();
  }
  function failed() {
    if(tornDown)return;
    ++issue;
    if(!lost){lost=true;attempt=0;if(!pendingCheck)schedule();else display(true)}
  }
  function errorState(e) {
    if(e.retryable){failed();return}
    if(e.status===401){reset();clearWorkspace();error(e);}
  }
  function refresh(manual=false) {
    if(tornDown || document.hidden || pendingCheck)return pendingCheck;
    if(!manual && !lost && Date.now()-lastCheck<800)return;
    cancelTimers();display(true);
    const start=epoch, startingIssue=issue, retrying=lost;
    pendingCheck=Promise.resolve().then(async()=>{
      if(!initialized)await initializeFrame();
      if(start!==epoch||tornDown)return;
      const page=currentPage, root=main.firstElementChild, old=board, dlg=document.querySelector('dialog[open]');
      const taskPage=main.querySelector('.dt-page'), comms=main.querySelector('.comms-page');
      const view=page==='overview'||(page==='tracker'&&['today','soon','late'].includes(stateFilter))?'overview':'tracker';
      const snapshot=await call('workspace',{view});
      if(start!==epoch||tornDown)return;
      if(old && (snapshot.user!==old.user || snapshot.url!==old.url)) {
        clearWorkspace();landing(snapshot);return;
      }
      const current=()=>start===epoch && !tornDown && !document.hidden && main.firstElementChild===root && currentPage===page && document.querySelector('dialog[open]')===dlg;
      if(!current())return;
      if(dlg){if(dlg.recover)await dlg.recover();return}
      if(comms){if(comms.recover)await comms.recover(current);return}
      if(taskPage){if(taskPage.recover)await taskPage.recover(snapshot,current);return}
      if(busy||main.contains(document.activeElement)&&document.activeElement.matches('input,textarea,[contenteditable=true]')){refreshBadge(snapshot.unreadCount);return}
      if(page==='tracker')show(snapshot);else landing(snapshot);
    }).then(()=>{
      if(start!==epoch || tornDown)return;
      if(issue!==startingIssue && lost){if(retrying)attempt=Math.min(attempt+1,delays.length-1);schedule();return}
      if(lost)$('#error').textContent='';
      reset();
    }).catch(e=>{
      if(start!==epoch||tornDown)return;
      if(!e.retryable){reset();error(e);return}
      if(retrying)attempt=Math.min(attempt+1,delays.length-1);
      lost=true;schedule();
    }).finally(()=>{pendingCheck=null;lastCheck=Date.now()});
    return pendingCheck;
  }
  button.onclick=()=>refresh(true);
  function resume() {
    if(document.hidden||(!board&&!lost)||tornDown)return;
    if(wasAway||lost){wasAway=false;refresh();}
  }
  document.addEventListener('visibilitychange',()=>{
    if(document.hidden){wasAway=true;cancelTimers();if(lost)display()}else resume();
  });
  addEventListener('blur',()=>{wasAway=true});
  addEventListener('focus',resume);
  addEventListener('offline',failed);
  addEventListener('online',resume);
  addEventListener('pageshow',e=>{if(e.persisted){wasAway=true;resume()}});
  return {failed,errorState,reset,ready(){initialized=true;},refresh,resume,
    get recovering(){return lost||!!pendingCheck},stop(){observer.disconnect();reset()}};
})();
