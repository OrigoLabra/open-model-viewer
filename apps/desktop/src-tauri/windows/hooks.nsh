; This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
; distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.

; NSIS installer hooks (bundle.windows.nsis.installerHooks). The only network access Open Model Viewer ever has: if the
; Microsoft Edge WebView2 Runtime is missing, the .exe installer asks, and only on Yes downloads Microsoft's Evergreen
; bootstrapper from Microsoft over HTTPS, checks that its Authenticode signature is valid and Microsoft's, and runs it.
; No (and every silent install, /S) downloads nothing. The app itself never downloads anything (src/webview2.rs).
; This file is UTF-8 with a BOM, so makensis reads the Finnish text right.

!include LogicLib.nsh
!include x64.nsh

!define OMV_WV2_GUID "{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"
!define OMV_WV2_BOOTSTRAPPER_URL "https://go.microsoft.com/fwlink/p/?LinkId=2124703"
!define OMV_WV2_MANUAL_URL "https://developer.microsoft.com/microsoft-edge/webview2/"
!define OMV_WV2_ASK "Microsoft Edge WebView2 Runtime puuttuu. Ladataanko ja asennetaanko se Microsoftilta nyt?$\r$\n$\r$\nThe Microsoft Edge WebView2 Runtime is missing. Download and install it from Microsoft now?"
!define OMV_WV2_DECLINED "WebView2 Runtimea ei ladattu. Open Model Viewer asennetaan, mutta se käynnistyy vasta, kun asennat WebView2 Runtimen Microsoftin sivulta:$\r$\n$\r$\nThe WebView2 Runtime was not downloaded. Open Model Viewer is installed, but it starts only after you install the WebView2 Runtime from Microsoft's page:$\r$\n$\r$\n${OMV_WV2_MANUAL_URL}"
!define OMV_WV2_FAILED "WebView2 Runtimen lataus tai asennus epäonnistui, tai tiedostoa ei ollut allekirjoittanut Microsoft. Asenna se Microsoftin sivulta:$\r$\n$\r$\nThe WebView2 Runtime could not be downloaded or installed, or the file was not signed by Microsoft. Install it from Microsoft's page:$\r$\n$\r$\n${OMV_WV2_MANUAL_URL}"

; Pushes 1 if the runtime is installed, else 0. Microsoft's documented check: the "pv" value under
; EdgeUpdate\Clients\{GUID}, per machine (WOW6432Node on 64-bit Windows) or per user; empty or 0.0.0.0 = not installed.
Function OmvWebView2Installed
  Push $0
  ${If} ${RunningX64}
    ReadRegStr $0 HKLM "SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\${OMV_WV2_GUID}" "pv"
  ${Else}
    ReadRegStr $0 HKLM "SOFTWARE\Microsoft\EdgeUpdate\Clients\${OMV_WV2_GUID}" "pv"
  ${EndIf}
  ${If} $0 == ""
  ${OrIf} $0 == "0.0.0.0"
    ReadRegStr $0 HKCU "Software\Microsoft\EdgeUpdate\Clients\${OMV_WV2_GUID}" "pv"
  ${EndIf}
  ${If} $0 == ""
  ${OrIf} $0 == "0.0.0.0"
    StrCpy $0 0
  ${Else}
    StrCpy $0 1
  ${EndIf}
  Exch $0
FunctionEnd

Function OmvEnsureWebView2
  Push $0
  Push $1
  Call OmvWebView2Installed
  Pop $0
  ${If} $0 == 1
    Goto omv_wv2_done
  ${EndIf}
  ; Silent installs answer No: nothing is downloaded without someone saying yes.
  MessageBox MB_YESNO|MB_ICONQUESTION "${OMV_WV2_ASK}" /SD IDNO IDYES omv_wv2_download
  MessageBox MB_OK|MB_ICONINFORMATION "${OMV_WV2_DECLINED}" /SD IDOK
  Goto omv_wv2_done

  omv_wv2_download:
  InitPluginsDir
  StrCpy $1 "$PLUGINSDIR\MicrosoftEdgeWebview2Setup.exe"
  DetailPrint "Downloading the WebView2 Runtime bootstrapper from Microsoft: ${OMV_WV2_BOOTSTRAPPER_URL}"
  ; The path goes to PowerShell in the environment, not in the command line (a user name may contain quotes).
  System::Call 'Kernel32::SetEnvironmentVariable(t "OMV_WV2_FILE", t "$1")'
  ; Download over HTTPS (TLS 1.2), then keep the file only if its Authenticode signature is valid (a trusted chain)
  ; and signed by Microsoft Corporation. Exit code 0 = downloaded and verified.
  nsExec::ExecToLog `powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "$$ErrorActionPreference = 'Stop'; [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12; Invoke-WebRequest -UseBasicParsing -Uri '${OMV_WV2_BOOTSTRAPPER_URL}' -OutFile $$env:OMV_WV2_FILE; $$s = Get-AuthenticodeSignature -LiteralPath $$env:OMV_WV2_FILE; if ($$s.Status -ne 'Valid' -or $$s.SignerCertificate.Subject -notmatch '(^|, )O=Microsoft Corporation(,|$$)') { Remove-Item -LiteralPath $$env:OMV_WV2_FILE -Force; exit 2 }; exit 0"`
  Pop $0
  ${If} $0 != 0
    Delete "$1"
    MessageBox MB_OK|MB_ICONEXCLAMATION "${OMV_WV2_FAILED}" /SD IDOK
    Goto omv_wv2_done
  ${EndIf}
  DetailPrint "Installing the WebView2 Runtime"
  ExecWait `"$1" /silent /install` $0
  Delete "$1"
  Call OmvWebView2Installed
  Pop $0
  ${If} $0 != 1
    MessageBox MB_OK|MB_ICONEXCLAMATION "${OMV_WV2_FAILED}" /SD IDOK
  ${EndIf}

  omv_wv2_done:
  Pop $1
  Pop $0
FunctionEnd

!macro NSIS_HOOK_PREINSTALL
  Call OmvEnsureWebView2
!macroend
