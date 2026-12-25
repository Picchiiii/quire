// PDF to Word through Microsoft Word. Presses OK on Word's prompt, but only in the instance this test started.
import { execFile } from 'node:child_process'
import { app, w, step, add, tool, go, save, errors } from './app.mjs'
const ps = `Add-Type 'using System;using System.Text;using System.Runtime.InteropServices;public class K{delegate bool P(IntPtr h,IntPtr l);[DllImport("user32.dll")]static extern bool EnumWindows(P p,IntPtr l);[DllImport("user32.dll")]static extern uint GetWindowThreadProcessId(IntPtr h,out uint p);[DllImport("user32.dll",CharSet=CharSet.Unicode)]static extern int GetClassName(IntPtr h,StringBuilder s,int n);[DllImport("user32.dll")]static extern bool PostMessage(IntPtr h,uint m,IntPtr w,IntPtr l);public static bool Go(uint pid){bool d=false;EnumWindows((h,l)=>{uint p;GetWindowThreadProcessId(h,out p);var s=new StringBuilder(99);GetClassName(h,s,99);if(p==pid&&s.ToString()=="NUIDialog"){PostMessage(h,0x100,(IntPtr)13,IntPtr.Zero);PostMessage(h,0x101,(IntPtr)13,IntPtr.Zero);d=true;}return true;},IntPtr.Zero);return d;}}'
$t=Get-Date; while(((Get-Date)-$t).TotalSeconds -lt 35){ Get-Process WINWORD -EA 0 | ? StartTime -gt $t | % { if([K]::Go($_.Id)){ 'pressed'; Start-Sleep 1 } }; Start-Sleep -Milliseconds 500 }`
await add('doc.pdf')
const press = new Promise(r => execFile('powershell.exe', ['-NoProfile', '-Command', ps], (_e, o) => r(o)))
await step('PDF to Word with Word', async () => { await tool('PDF to Word'); await go(45000); console.log(await w.locator('.tip').allTextContents()); return save() })
console.log('console errors:', errors.length ? errors : 'none'); await app.close(); console.log('prompt:', (await press).trim().split(/\s+/)[0] || 'not shown')
