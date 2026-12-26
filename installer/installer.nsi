; Burrow Server for Windows. Built by tools/release/build-installer.sh, which fills in VERSION.
; Installs for this user only, no admin rights. The program folder is fixed; the person picks where the archive lives.
; The uninstaller removes only what was installed: never the archive.
Unicode true
!include "MUI2.nsh"
!include "LogicLib.nsh"
!define APPNAME "Burrow Server"
!define VERSION "0.0.0"
!define EXE "Burrow Server.exe"
!define RUN '"$INSTDIR\app\src\desktop.js"'
!define UNINSTKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\BurrowServer"
Name "${APPNAME}"
OutFile "dist\Burrow-Server-Setup-${VERSION}.exe"
InstallDir "$LOCALAPPDATA\Programs\Burrow Server"
RequestExecutionLevel user
SetCompressor /SOLID lzma
Var Archive

!define MUI_ICON "icon.ico"
!define MUI_UNICON "icon.ico"
!define MUI_WELCOMEPAGE_TITLE "Burrow Server ${VERSION}"
!define MUI_WELCOMEPAGE_TEXT "A self-running archive of publicly available footage. Tell it what to look for, and it keeps watching.$\r$\n$\r$\nIt runs quietly in the background whenever you're signed in, and you look after it in your browser. No admin rights needed, and nothing else to install."
!insertmacro MUI_PAGE_WELCOME
!define MUI_PAGE_HEADER_TEXT "Where should the archive live?"
!define MUI_PAGE_HEADER_SUBTEXT "Pick a drive with plenty of room."
!define MUI_DIRECTORYPAGE_TEXT_TOP "Footage and its records are kept in this folder. If it already holds a Burrow Server archive, that archive is used as it is."
!define MUI_DIRECTORYPAGE_TEXT_DESTINATION "Archive folder"
!define MUI_DIRECTORYPAGE_VARIABLE $Archive
!define MUI_PAGE_CUSTOMFUNCTION_LEAVE CheckArchive
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN
!define MUI_FINISHPAGE_RUN_TEXT "Open the dashboard"
!define MUI_FINISHPAGE_RUN_FUNCTION OpenDashboard
!insertmacro MUI_PAGE_FINISH
!define MUI_UNCONFIRMPAGE_TEXT_TOP "The program will be removed. Your archive folder and everything in it stays."
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

Function .onInit
  ReadRegStr $Archive HKCU "Software\BurrowServer" "Archive"
  ${If} $Archive == ""
    StrCpy $Archive "$PROFILE\burrow-archive"
  ${EndIf}
FunctionEnd

Function CheckArchive
  StrLen $0 $INSTDIR
  StrCpy $1 $Archive $0
  ${If} $1 == $INSTDIR
    MessageBox MB_OK|MB_ICONEXCLAMATION "That's the program's own folder. Please pick another one for the archive."
    Abort
  ${EndIf}
FunctionEnd

Function OpenDashboard
  ExecShell "" "$INSTDIR\${EXE}" '${RUN} open' SW_HIDE
FunctionEnd

Section "Install"
  ; An update leaves the desktop alone: only a first install adds the icon, so one that was moved or deleted stays that way.
  StrCpy $R9 "first"
  IfFileExists "$INSTDIR\${EXE}" 0 +2
  StrCpy $R9 "update"
  ; An update is started by the running server: give it a moment to answer the page and stop by itself.
  IfSilent 0 +2
  Sleep 3000
  nsExec::Exec 'taskkill /IM "${EXE}" /F'
  Sleep 1500
  SetOutPath "$INSTDIR"
  RMDir /r "$INSTDIR\app"
  File /r "dist\win-unpacked\*.*"
  File "icon.ico"
  FileOpen $0 "$INSTDIR\archive-folder.txt" w
  FileWriteUTF16LE /BOM $0 "$Archive"
  FileClose $0
  WriteUninstaller "$INSTDIR\Uninstall Burrow Server.exe"
  CreateDirectory "$SMPROGRAMS\Burrow Server"
  CreateShortcut "$SMPROGRAMS\Burrow Server\Burrow Server.lnk" "$INSTDIR\${EXE}" '${RUN} open' "$INSTDIR\icon.ico" 0 SW_SHOWMINIMIZED
  CreateShortcut "$SMPROGRAMS\Burrow Server\Burrow Server commands.lnk" "$SYSDIR\cmd.exe" '/k burrow-server.cmd help' "$INSTDIR\icon.ico"
  CreateShortcut "$SMPROGRAMS\Burrow Server\Uninstall Burrow Server.lnk" "$INSTDIR\Uninstall Burrow Server.exe"
  StrCmp $R9 "update" +2
  CreateShortcut "$DESKTOP\Burrow Server.lnk" "$INSTDIR\${EXE}" '${RUN} open' "$INSTDIR\icon.ico" 0 SW_SHOWMINIMIZED
  CreateShortcut "$SMSTARTUP\Burrow Server.lnk" "$INSTDIR\${EXE}" '${RUN} start' "$INSTDIR\icon.ico" 0 SW_SHOWMINIMIZED
  WriteRegStr HKCU "Software\BurrowServer" "Archive" "$Archive"
  WriteRegStr HKCU "${UNINSTKEY}" "DisplayName" "${APPNAME}"
  WriteRegStr HKCU "${UNINSTKEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UNINSTKEY}" "Publisher" "vanir-hiem"
  WriteRegStr HKCU "${UNINSTKEY}" "DisplayIcon" "$INSTDIR\icon.ico"
  WriteRegStr HKCU "${UNINSTKEY}" "UninstallString" '"$INSTDIR\Uninstall Burrow Server.exe"'
  WriteRegDWORD HKCU "${UNINSTKEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINSTKEY}" "NoRepair" 1
  ExecShell "" "$INSTDIR\${EXE}" '${RUN} start' SW_HIDE
SectionEnd

Section "Uninstall"
  nsExec::Exec 'taskkill /IM "${EXE}" /F'
  Sleep 1500
  Delete "$DESKTOP\Burrow Server.lnk"
  Delete "$SMSTARTUP\Burrow Server.lnk"
  RMDir /r "$SMPROGRAMS\Burrow Server"
  RMDir /r "$INSTDIR\app"
  RMDir /r "$INSTDIR\updates"
  Delete "$INSTDIR\${EXE}"
  Delete "$INSTDIR\burrow-server.cmd"
  Delete "$INSTDIR\NODE-LICENSE.txt"
  Delete "$INSTDIR\icon.ico"
  Delete "$INSTDIR\archive-folder.txt"
  Delete "$INSTDIR\server.log"
  Delete "$INSTDIR\Uninstall Burrow Server.exe"
  RMDir "$INSTDIR"
  DeleteRegKey HKCU "${UNINSTKEY}"
  DeleteRegKey HKCU "Software\BurrowServer"
SectionEnd
