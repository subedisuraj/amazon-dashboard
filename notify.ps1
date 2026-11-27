# Shows a Windows toast notification. Clicking it opens the dashboard.
param(
  [Parameter(Mandatory)][string]$Title,
  [Parameter(Mandatory)][string]$Body,
  [string]$Open
)

[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null
[Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] | Out-Null

function Esc([string]$s) { [System.Security.SecurityElement]::Escape($s) }

$launch = ''
if ($Open) { $launch = " activationType=`"protocol`" launch=`"$(Esc ([Uri]$Open).AbsoluteUri)`"" }
$lines = ($Body -split "`n" | ForEach-Object { "<text>$(Esc $_)</text>" }) -join ''

$xml = New-Object Windows.Data.Xml.Dom.XmlDocument
$xml.LoadXml("<toast scenario=`"reminder`"$launch><visual><binding template=`"ToastGeneric`"><text>$(Esc $Title)</text>$lines</binding></visual><actions><action content=`"Open dashboard`" activationType=`"protocol`" arguments=`"$(Esc ([Uri]$Open).AbsoluteUri)`"/><action content=`"Dismiss`" activationType=`"system`" arguments=`"dismiss`"/></actions></toast>")

# Registered AppUserModelID for Windows PowerShell, so the toast shows without installing anything.
$appId = '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\WindowsPowerShell\v1.0\powershell.exe'
[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($appId).Show([Windows.UI.Notifications.ToastNotification]::new($xml))
