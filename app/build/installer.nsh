; Orbit installer extras: the Microsoft Visual C++ runtime the emulators need (PCSX2, shadPS4, Dolphin...).
; Installed only when it is missing; Windows asks for permission once.
!macro customInstall
  SetRegView 64
  ReadRegDWORD $0 HKLM "SOFTWARE\Microsoft\VisualStudio\14.0\VC\Runtimes\x64" "Installed"
  SetRegView 32
  ReadRegDWORD $1 HKLM "SOFTWARE\Microsoft\VisualStudio\14.0\VC\Runtimes\x64" "Installed"
  ${If} $0 != 1
  ${AndIf} $1 != 1
    DetailPrint "Installing Microsoft Visual C++ runtime..."
    ExecShellWait "" "$INSTDIR\resources\redist\vc_redist.x64.exe" "/install /quiet /norestart"
  ${EndIf}
!macroend
