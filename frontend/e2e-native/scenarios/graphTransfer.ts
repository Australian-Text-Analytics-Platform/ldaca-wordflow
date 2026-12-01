import { browser, $, expect } from '@wdio/globals';
import { Key } from 'webdriverio';
import { request } from '@/api/client';
import { expectSameGraphCenter, settledGraphCamera } from './graphCamera';

/** Shared input routing and graph state; the native lane replays Tauri drops
 * because the embedded driver cannot perform an HTML drag. */
export async function graphTransferScenario(base: string, name: string) {
  await request(base,'/api/project/import','post',{body:{sources:[{table_name:name,sql:"SELECT 'Café 猫' AS text"}]}});
  await $('button[aria-label="Frequency"]').click();
  await $('button[aria-label="Fit view"]').click();
  const node = $(`.react-flow__node[data-id="${name}"]`);
  const card = node.$('[data-testid$="card"]');
  const panel = $('[data-input-destination]');
  await card.waitForDisplayed(); await panel.waitForDisplayed();
  await expect(card).toHaveAttribute('draggable','true');
  const initial = await node.getAttribute('style');
  const native = await browser.execute(() => '__TAURI_INTERNALS__' in window);
  if (!native) {
    for (const theme of ['light-2026', 'dark-2026']) {
      await browser.execute(({name,theme}) => {
        document.documentElement.setAttribute('data-theme',theme);
        const card = document.querySelector(`.react-flow__node[data-id="${name}"] [data-testid$="card"]`)!;
        card.dispatchEvent(new DragEvent('dragstart',{bubbles:true,dataTransfer:new DataTransfer()}));
      },{name,theme});
      await expect(panel).toHaveAttribute('data-drop-guide','Add data block here');
      expect(await panel.execute((element)=>getComputedStyle(element,'::after').pointerEvents)).toBe('none');
      await browser.saveScreenshot(`./.tmp/wdio/drop-guide-node-${theme}.png`);
      await browser.execute((name) => {
        document.querySelector(`.react-flow__node[data-id="${name}"] [data-testid$="card"]`)!
          .dispatchEvent(new DragEvent('dragend',{bubbles:true}));
        const dataTransfer = new DataTransfer();
        dataTransfer.items.add(new File(['text'],'guide.csv'));
        window.dispatchEvent(new DragEvent('dragenter',{dataTransfer}));
      },name);
      await expect(panel).not.toHaveAttribute('data-drop-guide');
      await expect($('body')).toHaveAttribute('data-file-drag','true');
      expect(await $('[data-project-file-drop="graph"]').execute((element)=>getComputedStyle(element,'::after').content)).toContain('Drop files to import');
      await browser.saveScreenshot(`./.tmp/wdio/drop-guide-file-${theme}.png`);
      await browser.execute(() => window.dispatchEvent(new DragEvent('dragend')));
      await expect($('body')).not.toHaveAttribute('data-file-drag');
    }
    await browser.execute(() => document.documentElement.setAttribute('data-theme','light-2026'));
  }
  if (native) {
    const position = await browser.execute((name) => {
      const card = document.querySelector(`.react-flow__node[data-id="${name}"] [data-testid$="card"]`)!;
      const panel = document.querySelector('[data-input-destination]')!;
      const dataTransfer = new DataTransfer();
      card.dispatchEvent(new DragEvent('dragstart',{bubbles:true,dataTransfer}));
      const rect = panel.getBoundingClientRect();
      const scale = /Mac|iPhone|iPad/.test(navigator.platform) ? 1 : devicePixelRatio;
      return { x: (rect.x + rect.width / 2) * scale, y: (rect.y + rect.height / 2) * scale };
    },name);
    await expect(panel).toHaveAttribute('data-drop-guide','Add data block here');
    await browser.tauri.execute(async ({core}, position) => {
      const views = await core.invoke('plugin:webview|get_all_webviews') as {label: string}[];
      return core.invoke('plugin:event|emit_to', {target:{kind:'Webview',label:views[0]!.label},event:'tauri://drag-enter',payload:{paths:[],position}});
    }, position);
    await expect(panel).toHaveAttribute('data-input-drag-over','true');
    await browser.execute((name) => {
      document.querySelector(`.react-flow__node[data-id="${name}"] [data-testid$="card"]`)!
        .dispatchEvent(new DragEvent('dragend',{bubbles:true}));
    },name);
    await browser.tauri.execute(async ({core}, position) => {
      const views = await core.invoke('plugin:webview|get_all_webviews') as {label: string}[];
      return core.invoke('plugin:event|emit_to', {target:{kind:'Webview',label:views[0]!.label},event:'tauri://drag-drop',payload:{paths:[],position}});
    }, position);
  } else await card.dragAndDrop(panel,{duration:1000});
  await expect(panel).toHaveText(expect.stringContaining(name));
  await expect(node).toHaveAttribute('style',initial ?? '');
  if (!native) {
    await panel.$('button=Remove all inputs').click();
    const row = $(`[role="button"]:has(> [data-testid="project-node-row-${name}"])`);
    await expect(row).toHaveAttribute('draggable', 'true');
    await row.dragAndDrop(panel, { duration: 1000 });
    await expect(panel).toHaveText(expect.stringContaining(name));
    await expect(row).toHaveAttribute('aria-pressed', 'false');
    await expect(node).toHaveAttribute('style', initial ?? '');
  }
  const mac = await browser.execute(() => /Mac|iPhone|iPad/.test(navigator.platform));
  if (native) {
    await browser.execute((mac) => {
      window.dispatchEvent(new KeyboardEvent('keydown',{key:mac?'Meta':'Control',metaKey:mac,ctrlKey:!mac,bubbles:true}));
    },mac);
    await expect(card).toHaveAttribute('draggable','false');
    await browser.execute(async ({name,mac}) => {
      const target = document.querySelector(`.react-flow__node[data-id="${name}"] [data-testid$="card"]`)!;
      const rect = target.getBoundingClientRect(), x=rect.x+rect.width/2, y=rect.y+rect.height/2;
      const event = (type:string,step:number,buttons:number) => new MouseEvent(type,{bubbles:true,cancelable:true,view:window,button:0,buttons,clientX:x+step*5,clientY:y+step*3,metaKey:mac,ctrlKey:!mac});
      target.dispatchEvent(event('mousedown',0,1));
      for(let step=1;step<=8;step++) { window.dispatchEvent(event('mousemove',step,1)); await new Promise((resolve)=>setTimeout(resolve,16)); }
      window.dispatchEvent(event('mouseup',8,0));
      window.dispatchEvent(new KeyboardEvent('keyup',{key:mac?'Meta':'Control',bubbles:true}));
    },{name,mac});
  } else {
    const modifier = mac ? Key.Command : Key.Control;
    await browser.action('key',{id:'graph-modifier'}).down(modifier).perform(true);
    try {
      await expect(card).toHaveAttribute('draggable','false');
      const point = await card.execute((element)=> {const r=element.getBoundingClientRect();return{x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)};}) as {x:number; y:number};
      const drag = browser.action('pointer').move(point).down();
      for (let step=1; step<=8; step++) drag.move({x:point.x+step*5,y:point.y+step*3,duration:60});
      await drag.up().perform(true);
    } finally { await browser.action('key',{id:'graph-modifier'}).up(modifier).perform(); }
  }
  await expect(node).not.toHaveAttribute('style',initial ?? '');
  const camera = await settledGraphCamera();
  await card.doubleClick();
  expectSameGraphCenter(camera, await settledGraphCamera());
  await expect(card).toHaveAttribute('draggable','true');
}
