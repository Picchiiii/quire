param([string]$App, [string]$In, [string]$Out, [string]$To)
$ErrorActionPreference = 'Stop'
# The leading comma stops PowerShell from unrolling Office collections.
# Late-bound calls through IDispatch: works even where the .NET Office interop assemblies don't match the installed Office.
function Invoke-Com($o, [string]$name, [object[]]$a = @()) { ,[System.__ComObject].InvokeMember($name, [Reflection.BindingFlags]::InvokeMethod, $null, $o, $a) }
function Get-Com($o, [string]$name) { ,[System.__ComObject].InvokeMember($name, [Reflection.BindingFlags]::GetProperty, $null, $o, $null) }
function Set-Com($o, [string]$name, $v) { [void][System.__ComObject].InvokeMember($name, [Reflection.BindingFlags]::SetProperty, $null, $o, [object[]]@($v)) }
$proc = @{ word = 'WINWORD'; powerpoint = 'POWERPNT'; excel = 'EXCEL' }[$App]
$before = @(Get-Process $proc -ErrorAction SilentlyContinue | ForEach-Object Id)
$code = 0; $x = $null
try {
  if ($App -eq 'word') {
    $x = New-Object -ComObject Word.Application
    Set-Com $x 'Visible' $false; Set-Com $x 'DisplayAlerts' 0; Set-Com $x 'AutomationSecurity' 3
    $d = Invoke-Com (Get-Com $x 'Documents') 'Open' @($In, $false, $true, $false)
    if ($To -eq 'docx') { [void](Invoke-Com $d 'SaveAs2' @($Out, 16)) }
    else { [void](Invoke-Com $d 'ExportAsFixedFormat' @($Out, 17, $false, 0, 0, 1, 1, 0, $true, $true, 1)) }
    [void](Invoke-Com $d 'Close' @(0)); [void](Invoke-Com $x 'Quit' @(0))
  } elseif ($App -eq 'powerpoint') {
    $x = New-Object -ComObject PowerPoint.Application
    Set-Com $x 'AutomationSecurity' 3
    $d = Invoke-Com (Get-Com $x 'Presentations') 'Open' @($In, -1, 0, 0)
    [void](Invoke-Com $d 'SaveAs' @($Out, 32)); [void](Invoke-Com $d 'Close')
    # PowerPoint is a single shared app: never close it while the user has decks open
    if ((Get-Com (Get-Com $x 'Presentations') 'Count') -eq 0 -and $before.Count -eq 0) { [void](Invoke-Com $x 'Quit') }
  } else {
    $x = New-Object -ComObject Excel.Application
    Set-Com $x 'Visible' $false; Set-Com $x 'DisplayAlerts' $false; Set-Com $x 'AutomationSecurity' 3
    $d = Invoke-Com (Get-Com $x 'Workbooks') 'Open' @($In, 0, $true)
    [void](Invoke-Com $d 'ExportAsFixedFormat' @(0, $Out, 0))
    [void](Invoke-Com $d 'Close' @($false)); [void](Invoke-Com $x 'Quit')
  }
} catch {
  $e = $_.Exception; while ($e.InnerException) { $e = $e.InnerException }
  [Console]::Error.WriteLine($e.Message); $code = 1
  # Only a hidden instance that this script started is stopped
  Get-Process $proc -ErrorAction SilentlyContinue | Where-Object { $before -notcontains $_.Id -and $_.MainWindowHandle -eq 0 } | Stop-Process -Force
}
exit $code
