import { browser,expect } from '@wdio/globals';
import { it } from 'mocha';
import { createHash } from 'node:crypto';
import { mkdtemp,writeFile,rm,mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { post,role,label,text,testId,screenshot } from './fixtures';

/** Known dark rectangles occupy the same raster coordinates after crop/rotation. */
function geometryPdf() {
  const objects:Buffer[]=[];
  const add=(value:string|Buffer) => {objects.push(Buffer.isBuffer(value)?value:Buffer.from(value));return objects.length;};
  const stream=(dictionary:string,data:Buffer) => Buffer.concat([Buffer.from(`<< ${dictionary} /Length ${data.length} >>\nstream\n`),data,Buffer.from('\nendstream')]);
  add('<< /Type /Catalog /Pages 2 0 R >>');add('');
  const pages:number[]=[];
  const rows=[
    {name:'Normal page',width:200,height:300,box:'[0 0 200 300]',extra:'',draw:'10 220 140 60 re f'},
    {name:'Rotated page',width:200,height:300,box:'[0 0 300 200]',extra:'/Rotate 90',draw:'20 10 60 140 re f'},
    {name:'Cropped page',width:200,height:300,box:'[0 0 400 500]',extra:'/CropBox [50 60 250 360]',draw:'60 280 140 60 re f'},
    {name:'Mixed-size page',width:400,height:300,box:'[0 0 400 300]',extra:'',draw:'10 220 140 60 re f'},
    {name:'Scanned page',width:200,height:300,box:'[0 0 200 300]',extra:'',draw:''},
  ];
  for (const row of rows) {
    let resources='<< >>';let draw=`0.6 g ${row.draw}`;
    if (!row.draw) {
      const pixels=Buffer.alloc(200*300*3,255);
      for(let y=20;y<80;y++) for(let x=10;x<150;x++) pixels.fill(153,(y*200+x)*3,(y*200+x)*3+3);
      const image=add(stream('/Type /XObject /Subtype /Image /Width 200 /Height 300 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode',deflateSync(pixels)));
      resources=`<< /XObject << /Scan ${image} 0 R >> >>`;draw='q 200 0 0 300 0 0 cm /Scan Do Q';
    }
    const content=add(stream('',Buffer.from(draw)));
    pages.push(add(`<< /Type /Page /Parent 2 0 R /MediaBox ${row.box} ${row.extra} /Resources ${resources} /Contents ${content} 0 R >>`));
  }
  objects[1]=Buffer.from(`<< /Type /Pages /Kids [${pages.map(id=>`${id} 0 R`).join(' ')}] /Count ${pages.length} >>`);
  const parts=[Buffer.from('%PDF-1.5\n')],offsets=[0];let length=parts[0]!.length;
  for(const [index,object] of objects.entries()) {const part=Buffer.concat([Buffer.from(`${index+1} 0 obj\n`),object,Buffer.from('\nendobj\n')]);offsets.push(length);parts.push(part);length+=part.length;}
  parts.push(Buffer.from(`xref\n0 ${objects.length+1}\n0000000000 65535 f \n${offsets.slice(1).map(n=>`${String(n).padStart(10,'0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length+1} /Root 1 0 R >>\nstartxref\n${length}\n%%EOF\n`));
  return {bytes:Buffer.concat(parts),rows};
}

it('renders embedded originals and aligned regions on normal, rotated, cropped, mixed-size and scanned pages',async () => {
  const temp=process.env.WORDFLOW_E2E_TEMP_DIR;if (!temp) throw new Error('Missing runner-owned temporary directory');
  const directory=await mkdtemp(join(temp,'pdf-geometry-'));
  const {bytes,rows}=geometryPdf();const id=createHash('sha256').update(bytes).digest('hex');
  const pdf=join(directory,'geometry.pdf');await writeFile(pdf,bytes);
  const literal=(value:string)=>`'${value.replaceAll("'","''")}'`;
  try {
    // Provider HTTP/parsing/publication have Rust mock coverage. This fixture isolates
    // authenticated project transport and the actual browser PDF.js renderer.
    const statements=[
      "CREATE TABLE wordflow.project_v3 AS SELECT singleton,3::INTEGER AS schema_version,description,created_at FROM wordflow.project",
      'DROP TABLE wordflow.project','ALTER TABLE wordflow.project_v3 RENAME TO project',
      "CREATE TABLE wordflow.publications(node_name VARCHAR PRIMARY KEY,relations JSON,bindings JSON)",
      'CREATE TABLE wordflow.source_files(id VARCHAR PRIMARY KEY,filename VARCHAR,media_type VARCHAR,byte_length UBIGINT,page_count UBIGINT,content BLOB,ownership_stamp UUID DEFAULT uuid())',
      'CREATE TABLE wordflow.source_references(schema_name VARCHAR,relation_name VARCHAR,field_path VARCHAR,source_id VARCHAR,PRIMARY KEY(schema_name,relation_name,field_path,source_id))',
      `INSERT INTO wordflow.source_files(id,filename,media_type,byte_length,page_count,content) SELECT '${id}','geometry.pdf','application/pdf',size,5,content FROM read_blob(${literal(pdf)})`,
      `CREATE TABLE data.pdf_geometry AS ${rows.map((row,index)=>`SELECT ${literal(row.name)} AS document,0::BIGINT AS block_id,'text' AS block_label,1::BIGINT AS block_order,NULL::BIGINT AS group_id,${index+1}::BIGINT AS sheet,{'file_id':'${id}','page_id':'geometry-${index+1}','width':${row.width}::BIGINT,'height':${row.height}::BIGINT,'bbox':[10,20,150,80]::DOUBLE[],'polygon':NULL::DOUBLE[][]} AS original`).join(' UNION ALL ')}`,
      "INSERT INTO wordflow.nodes(table_name,document_column) VALUES ('pdf_geometry','document')",
      `INSERT INTO wordflow.arrow_metadata VALUES ('data','pdf_geometry','["original"]','org.ldaca.wordflow.pdf_location.v1',${literal(JSON.stringify({source_files:[id]}))})`,
      `INSERT INTO wordflow.arrow_metadata VALUES ('data','pdf_geometry','["sheet"]','org.ldaca.wordflow.pdf_page.v1',${literal(JSON.stringify({pdf_pages:Object.fromEntries(rows.map((_,index)=>[`geometry-${index+1}`,index+1]))}))})`,
      `INSERT INTO wordflow.source_references VALUES ('data','pdf_geometry','["original"]','${id}')`,
    ];
    const prepared=await post('/api/project/sql',{statements:statements.map(sql=>({sql})),response:'command'});
    if (!prepared.ok) throw new Error(await prepared.text());
    await rm(pdf); // No external original remains when the viewer opens.
    await browser.setViewport({width:1500,height:1000});await browser.url('/');
    await role('button',{name:'Select pdf_geometry',exact:true}).click();
    await role('cell',{name:'Normal page',exact:true},testId('project-data-overlay')).click();
    await expect(role('dialog',{name:'Row Details',exact:true})).toBeDisplayed();
    await browser.waitUntil(async()=>browser.execute(()=>{
      const dialog=document.querySelector('[role="dialog"]');
      const title=dialog?.querySelector('h2')?.getBoundingClientRect();
      const toggle=dialog?.querySelector('button[aria-label^="Show original PDF"]')?.getBoundingClientRect();
      const content=dialog?.querySelector('[data-testid="row-detail-scroll"]')?.getBoundingClientRect();
      return !!title && !!toggle && !!content && toggle.left>title.right && toggle.top<content.top && Math.abs(toggle.top-title.top)<20;
    }),{timeoutMsg:'PDF toggle is not in the upper-right dialog header'});
    await screenshot('pdf-collapsed.png');
    await role('button',{name:'Show original PDF for original: geometry.pdf',exact:true}).click();
    await browser.waitUntil(async()=>browser.execute(()=>{
      const content=document.querySelector('[data-testid="row-detail-scroll"]')?.getBoundingClientRect();
      const canvas=document.querySelector('canvas[aria-label="Original PDF page"]')?.getBoundingClientRect();
      return !!content && !!canvas && canvas.left>=content.right;
    }),{timeoutMsg:'Original PDF is not to the right of extracted content'});
    for(const [index,row] of rows.entries()) {
      await expect(text(row.name,{exact:true},role('dialog',{name:'Row Details',exact:true}))).toBeDisplayed();
      await expect(label('Extracted block highlight')).toBeDisplayed();
      await browser.waitUntil(async()=> browser.execute((width:number,height:number)=>{
        const canvas=document.querySelector<HTMLCanvasElement>('canvas[aria-label="Original PDF page"]');
        const context=canvas?.getContext('2d');if (!context || !canvas?.width) return false;
        const center=context.getImageData(Math.round(80/width*canvas.width),Math.round(50/height*canvas.height),1,1).data;
        const outside=context.getImageData(Math.round(5/width*canvas.width),Math.round(5/height*canvas.height),1,1).data;
        return center[0]! > 120 && center[0]! < 180 && outside[0]! > 240;
      },row.width,row.height),{timeoutMsg:`Highlight frame does not match ${row.name}`});
      await screenshot(`pdf-${index+1}.png`);
      if(index<rows.length-1) await role('button',{name:'Next row',exact:true}).click();
    }
    await role('button',{name:'Zoom in',exact:true}).click();
    await role('button',{name:'Fit to width',exact:true}).click();
    await role('button',{name:'Previous page',exact:true}).click();
    await expect(label('Extracted block highlight')).not.toExist();
    await role('button',{name:'Next page',exact:true}).click();
    await expect(label('Extracted block highlight')).toBeDisplayed();
    await browser.setViewport({width:480,height:950});
    await browser.waitUntil(async()=>browser.execute(()=>{
      const content=document.querySelector('[data-testid="row-detail-scroll"]')?.getBoundingClientRect();
      const canvas=document.querySelector('canvas[aria-label="Original PDF page"]')?.getBoundingClientRect();
      return !!content && !!canvas && canvas.top>=content.bottom;
    }),{timeoutMsg:'Narrow Row Details does not stack the original below extracted content'});
    await expect(label('Extracted block highlight')).toBeDisplayed();
    await screenshot('pdf-narrow.png');
    const nativeDirectory=process.env.WORDFLOW_PDF_QA_DIR;
    if(nativeDirectory) {
      await mkdir(nativeDirectory,{recursive:true});
      const saved=await post('/api/project/save',{path:join(nativeDirectory,'geometry.wfpj')});
      if (!saved.ok) throw new Error(await saved.text());
    }
  } finally {await rm(directory,{recursive:true,force:true});}
});
