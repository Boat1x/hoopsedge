#!/usr/bin/env node
/** Controlled legacy import. Default mode validates and rolls back; --apply commits.
 * A local SQLite export and an explicit, verified identity map are required.
 * No identity is inferred from an email/name and existing rows are never overwritten.
 */
import {DatabaseSync} from 'node:sqlite';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {pathToFileURL} from 'node:url';
const TABLES=['profiles','pick_shares','tails','app_drafts','app_tickets','app_shares','app_tails','app_follows','app_blocks','app_reports','app_event_snapshots','app_result_audit','app_predictions'];
const OWNER_COLUMNS=new Set(['user_id','owner_id','creator_id','reporter_id']);
export function mapLegacyRow(table,row,mapping){
 if(!TABLES.includes(table))throw Error('Unsupported legacy table');
 const out={...row};
 for(const column of OWNER_COLUMNS)if(column in out){
  const id=mapping[out[column]];
  if(typeof id!=='string'||!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id))throw Error('Every source identity requires an explicitly verified Slide user ID mapping.');
  out[column]='supabase:'+id.toLowerCase();
 }
 return out;
}
async function main(){
 const args=process.argv.slice(2),source=args[args.indexOf('--source')+1],mapFile=args[args.indexOf('--mapping')+1];
 if(!args.includes('--source')||!args.includes('--mapping')||!process.env.SLIDE_IMPORT_DATABASE_URL)throw Error('Use --source /private/export.sqlite --mapping /private/verified-map.json. Set SLIDE_IMPORT_DATABASE_URL through your secret manager. Default is dry-run; add --apply to commit.');
 const mapping=JSON.parse(await readFile(mapFile,'utf8'));
 if(Object.keys(mapping).length!==new Set(Object.values(mapping)).size)throw Error('Multiple source accounts cannot be merged automatically into one Slide identity.');
 const sourceDb=new DatabaseSync(source,{readOnly:true});
 const require=createRequire(new URL('../../web/package.json',import.meta.url));
 const sql=require('postgres')(process.env.SLIDE_IMPORT_DATABASE_URL,{max:1,prepare:false});
 const counts={};const dryRun=!args.includes('--apply');
 try{
  await sql.begin(async tx=>{
   await tx`SET TRANSACTION ISOLATION LEVEL SERIALIZABLE`;
   for(const target of Object.values(mapping)){
    const users=await tx`SELECT id FROM auth.users WHERE id=${target}::uuid`;
    if(users.length!==1)throw Error('A mapped Slide user does not exist. Nothing imported.');
   }
   const deleting=new Set();
   if(sourceDb.prepare("SELECT name FROM sqlite_master WHERE name='app_deletions'").get())for(const row of sourceDb.prepare('SELECT user_id FROM app_deletions').all())deleting.add(row.user_id);
   for(const table of TABLES){
    const exists=sourceDb.prepare('SELECT name FROM sqlite_master WHERE type=\'table\' AND name=?').get(table);if(!exists)continue;
    const rows=sourceDb.prepare('SELECT * FROM "'+table+'"').all();counts[table]={source:rows.length,inserted:0,identical:0,deletedAccountsSkipped:0};
    const columns=await tx`SELECT column_name FROM information_schema.columns WHERE table_schema='ufc' AND table_name=${table}`;
    const allowed=new Set(columns.map(c=>c.column_name));
    for(const raw of rows){
     if([...OWNER_COLUMNS].some(k=>deleting.has(raw[k]))){counts[table].deletedAccountsSkipped++;continue}
     const row=mapLegacyRow(table,raw,mapping),keys=Object.keys(row);
     if(keys.some(k=>!allowed.has(k)))throw Error('Source schema differs from Slide. Review the export before importing.');
     const insert=await tx.unsafe('INSERT INTO ufc."'+table+'" ('+keys.map(k=>'"'+k+'"').join(',')+') VALUES ('+keys.map((_,i)=>'$'+(i+1)).join(',')+') ON CONFLICT DO NOTHING',keys.map(k=>row[k]));
     if(insert.count){counts[table].inserted++;continue}
     const matches=await tx.unsafe('SELECT 1 FROM ufc."'+table+'" WHERE '+keys.map((k,i)=>'"'+k+'" IS NOT DISTINCT FROM $'+(i+1)).join(' AND ')+' LIMIT 1',keys.map(k=>row[k]));
     if(!matches.length)throw Error('A legacy record conflicts with existing Slide data. Transaction rolled back; nothing overwritten.');
     counts[table].identical++;
    }
   }
   if(dryRun)throw Object.assign(Error('Dry run complete'),{dryRun:true});
   await tx`SELECT setval(pg_get_serial_sequence('ufc.app_result_audit','id'),COALESCE((SELECT MAX(id) FROM ufc.app_result_audit),1),EXISTS(SELECT 1 FROM ufc.app_result_audit))`;
  });
 }catch(e){if(!e.dryRun)throw e}finally{sourceDb.close();await sql.end()}
 console.log(JSON.stringify({mode:dryRun?'validated-and-rolled-back':'committed',counts},null,2));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)main().catch(e=>{console.error(e.message);process.exitCode=1});
