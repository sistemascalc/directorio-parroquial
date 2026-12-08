'use strict';
const fs=require('node:fs'),path=require('node:path');
const {validateConnection}=require('../sync');
try{process.loadEnvFile(path.join(__dirname,'..','.env'));}catch(e){if(e.code!=='ENOENT')throw e;}
const config=validateConnection({url:process.env.SUPABASE_URL,key:process.env.SUPABASE_ANON_KEY});
fs.writeFileSync(path.join(__dirname,'..','cloud-defaults.json'),JSON.stringify(config,null,2)+'\n');
console.log('Configuración pública guardada. Los usuarios iniciarán sesión en cada PC.');
