[Setup]
AppName=Subline
AppVersion=1.0.0
AppPublisher=Chaniru Weerasinghe
DefaultDirName={autopf}\Subline
DefaultGroupName=Subline
OutputDir=..\dist
OutputBaseFilename=Subline-Setup-v1.0.0
Compression=lzma2
SolidCompression=yes
WizardStyle=modern

[Tasks]
Name: "desktopicon"; Description: "Create a desktop shortcut"; GroupDescription: "Additional shortcuts:"

[Files]
Source: "..\dist\Subline.exe"; DestDir: "{app}"; Flags: ignoreversion

[Icons]
Name: "{group}\Subline"; Filename: "{app}\Subline.exe"
Name: "{commondesktop}\Subline"; Filename: "{app}\Subline.exe"; Tasks: desktopicon

[Run]
Filename: "{app}\Subline.exe"; Description: "Launch Subline"; Flags: nowait postinstall skipifsilent
