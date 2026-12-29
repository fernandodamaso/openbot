; electron-builder includes this file in the NSIS installer. Its `protocols` setting registers the
; openbot:// scheme only on macOS and Linux, so the installer writes the Windows key itself.
; The application writes the same key at each start (`src/main/index.ts`).

; A chosen folder such as D:\OpenBot inherits Modify rights for "Authenticated Users" from the drive
; root, so another account could replace OpenBot.exe. Give access only to this user, SYSTEM and
; Administrators, as %LOCALAPPDATA% does, and reset the files to inherit it. This runs before the
; files are copied at each install and update, because an update deletes the folder. The installer
; makes the folder, so this user owns it and icacls can change it. On a drive with no ACLs, such as
; exFAT, icacls fails and the install continues.
!macro openBotRestrictInstallDirectory
  Push $0
  Push $1
  ReadEnvStr $0 USERDOMAIN
  ReadEnvStr $1 USERNAME
  nsExec::ExecToLog '"$SYSDIR\icacls.exe" "$INSTDIR" /inheritance:r /grant:r "*S-1-5-18:(OI)(CI)F" "*S-1-5-32-544:(OI)(CI)F" "$0\$1:(OI)(CI)F" /Q'
  Pop $0
  ${if} $0 == 0
    nsExec::ExecToLog '"$SYSDIR\icacls.exe" "$INSTDIR\*" /reset /T /C /Q'
    Pop $0
  ${endIf}
  Pop $1
  Pop $0
!macroend

!macro openBotStartWhenShellFails RESULT FILE ARGUMENTS
  ${if} ${RESULT} != "ok"
  ${andIf} ${RESULT} != "fallback"
    Exec '"${FILE}" ${ARGUMENTS}'
  ${endIf}
!macroend

!macro customAfterStartApp
  !insertmacro openBotStartWhenShellFails $0 "$appExe" "$startAppArgs"
!macroend

!macro openBotStartRestoredApp
  ReadRegStr $1 SHCTX "${INSTALL_REGISTRY_KEY}" InstallLocation
  ${if} ${isUpdated}
  ${andIf} ${isForceRun}
  ${andIf} $1 != ""
  ${andIf} ${FileExists} "$1\${APP_EXECUTABLE_FILENAME}"
  ${andIf} ${FileExists} "$1\resources\app.asar"
    HideWindow
    ${StdUtils.ExecShellAsUser} $0 "$1\${APP_EXECUTABLE_FILENAME}" "open" ""
    !insertmacro openBotStartWhenShellFails $0 "$1\${APP_EXECUTABLE_FILENAME}" ""
  ${endIf}
!macroend

!macro customAppCannotBeClosed
  !ifndef BUILD_UNINSTALLER
    ${if} ${Silent}
      !insertmacro openBotStartRestoredApp
    ${endIf}
  !endif
!macroend

; This replaces the check after the earlier version is removed, so it keeps that check first.
!macro customUnInstallCheck
  ${if} ${Errors}
    DetailPrint `Uninstall was not successful. Not able to launch uninstaller!`
  ${elseIf} $R0 != 0
    MessageBox MB_OK|MB_ICONEXCLAMATION "$(uninstallFailed): $R0" /SD IDOK
    DetailPrint `Uninstall was not successful. Uninstaller error code: $R0.`
    SetErrorLevel 2
    !insertmacro openBotStartRestoredApp
    Quit
  ${endIf}
  CreateDirectory "$INSTDIR"
  !insertmacro openBotRestrictInstallDirectory
!macroend

!macro customInstall
  WriteRegStr SHCTX "Software\Classes\openbot" "" "URL:OpenBot invitations"
  WriteRegStr SHCTX "Software\Classes\openbot" "URL Protocol" ""
  WriteRegStr SHCTX "Software\Classes\openbot\DefaultIcon" "" "$appExe,0"
  WriteRegStr SHCTX "Software\Classes\openbot\shell\open\command" "" '"$appExe" "%1"'
  !insertmacro openBotCompleteInstalledFiles
  !insertmacro openBotRemoveAppFromDataFolder
  !insertmacro openBotRemoveAppAboveInstallDirectory
!macroend

; OpenBot keeps the agent workspaces in %USERPROFILE%\OpenBot (`src/backend/agent-store.ts`) and its
; user data in %APPDATA%\OpenBot (`app.setName` in `src/main/index.ts`). The uninstaller deletes the
; installation folder, and an update moves each file in it to a temporary folder that it then
; deletes. An installation folder must not be one of these folders or a folder that holds one.
; Sets OUT to "1" when the folder in the variable PATH is such a folder, otherwise to "0". A
; trailing backslash is removed from PATH. OUT must not be PATH, $R8 or $R9.
!macro openBotHoldsUserData PATH OUT
  Push $R8
  Push $R9
  StrCpy ${OUT} "0"
  StrCpy $R9 ${PATH} 1 -1
  ${if} $R9 == "\"
    StrCpy ${PATH} ${PATH} -1
  ${endIf}
  ${if} ${PATH} != ""
    !insertmacro openBotHolds ${PATH} "$PROFILE\OpenBot" ${OUT}
    !insertmacro openBotHolds ${PATH} "$APPDATA\OpenBot" ${OUT}
  ${endIf}
  Pop $R9
  Pop $R8
!macroend

!macro openBotHolds PATH FOLDER OUT
  StrLen $R9 ${PATH}
  StrCpy $R8 "${FOLDER}" $R9
  ${if} $R8 == ${PATH}
    StrCpy $R8 "${FOLDER}" 1 $R9
    ${if} $R8 == ""
    ${orIf} $R8 == "\"
      StrCpy ${OUT} "1"
    ${endIf}
  ${endIf}
!macroend

!macro openBotRepairFolderWithoutBackslash PATH
  Push $R8
  Push $R9
  StrCpy $R8 ${PATH} 1 1
  StrCpy $R9 ${PATH} 1 2
  ${if} $R8 == ":"
  ${andIf} $R9 != "\"
  ${andIf} $R9 != "/"
    StrCpy $R8 ${PATH} 2
    StrCpy $R9 ${PATH} "" 2
    System::Call 'kernel32::GetFullPathNameW(w "$R8\$R9", i ${NSIS_MAX_STRLEN}, w .R8, p 0)'
    System::Call 'kernel32::GetFullPathNameW(w "${PATH}", i ${NSIS_MAX_STRLEN}, w .R9, p 0)'
    StrCpy ${PATH} $R8 "" 3
    ${if} ${PATH} == ""
      StrCpy ${PATH} "$LocalAppData\Programs\${APP_FILENAME}"
    ${elseIf} ${FileExists} "$R8\${APP_EXECUTABLE_FILENAME}"
      StrCpy ${PATH} $R8
    ${elseIf} ${FileExists} "$R9\${APP_EXECUTABLE_FILENAME}"
      StrCpy ${PATH} $R9
    ${elseIf} ${FileExists} "$R8\*.*"
      StrCpy ${PATH} "$LocalAppData\Programs\${APP_FILENAME}"
    ${else}
      StrCpy ${PATH} $R8
    ${endIf}
  ${endIf}
  Pop $R9
  Pop $R8
!macroend

!ifndef BUILD_UNINSTALLER
  ; "1" when the registry names an earlier installation in a folder with user data.
  Var openBotRegisteredInDataFolder
  ; The folder with user data that holds an earlier OpenBot.exe. The update removes that copy.
  Var openBotDataFolderInstall

  ; The assisted installer accepted a folder that did not exist yet, so a first installation could go
  ; to %USERPROFILE%\OpenBot, and the app then made the agent folders in it. The earlier uninstaller
  ; would move them with the app files and delete them, or it stops the update with "Failed to
  ; uninstall old application files". Do not run that uninstaller: `customCheckAppRunning` removes its
  ; registry entry, and `customInstall` removes only the app files. A copy whose registry entry is
  ; already gone, for example after an install that stopped, is removed too. An update installs in the
  ; default folder: this macro sets it for a silent run, and in a visible run the page after the folder
  ; page (`customPageAfterChangeDir`) refuses the folder with user data.
  !macro customInit
    ReadRegStr $1 SHCTX "${INSTALL_REGISTRY_KEY}" InstallLocation
    StrCpy $0 $1
    !insertmacro openBotRepairFolderWithoutBackslash $1
    ${if} $1 != $0
      WriteRegStr SHCTX "${INSTALL_REGISTRY_KEY}" InstallLocation $1
      WriteRegStr SHCTX "${UNINSTALL_REGISTRY_KEY}" UninstallString '"$1\${UNINSTALL_FILENAME}" /currentuser'
      DeleteRegValue SHCTX "${INSTALL_REGISTRY_KEY}" KeepShortcuts
      ${if} $INSTDIR == $0
        StrCpy $INSTDIR $1
      ${endIf}
    ${endIf}
    !insertmacro openBotRepairFolderWithoutBackslash $INSTDIR
    !insertmacro openBotHoldsUserData $1 $0
    ${if} $0 == "1"
      StrCpy $openBotRegisteredInDataFolder "1"
      ${if} ${FileExists} "$1\${APP_EXECUTABLE_FILENAME}"
        StrCpy $openBotDataFolderInstall $1
      ${endIf}
    ${elseIf} ${FileExists} "$PROFILE\OpenBot\${APP_EXECUTABLE_FILENAME}"
      StrCpy $openBotDataFolderInstall "$PROFILE\OpenBot"
    ${elseIf} ${FileExists} "$APPDATA\OpenBot\${APP_EXECUTABLE_FILENAME}"
      StrCpy $openBotDataFolderInstall "$APPDATA\OpenBot"
    ${endIf}
    !insertmacro openBotHoldsUserData $INSTDIR $0
    ${if} $0 == "1"
      StrCpy $INSTDIR "$LocalAppData\Programs\${APP_FILENAME}"
    ${endIf}
    ${if} $openBotRegisteredInDataFolder != "1"
    ${andIf} $1 != ""
    ${andIf} ${FileExists} "$1\*.*"
      Push $1
      !insertmacro openBotStopWhenTempDriveIsFull
    ${endIf}
  !macroend

  LangString openBotUpdateSpace 1033 "There is not enough free space on drive $R8 to update ${PRODUCT_NAME}. Free at least $R9 MB on this drive, then try again."
  LangString openBotUpdateSpace 1031 "Auf Laufwerk $R8 ist nicht genug freier Speicherplatz, um ${PRODUCT_NAME} zu aktualisieren. Gib mindestens $R9 MB auf diesem Laufwerk frei und versuche es dann erneut."
  LangString openBotUpdateSpace 1036 "Il n'y a pas assez d'espace libre sur le lecteur $R8 pour mettre à jour ${PRODUCT_NAME}. Libérez au moins $R9 Mo sur ce lecteur, puis réessayez."
  LangString openBotUpdateSpace 3082 "No hay suficiente espacio libre en la unidad $R8 para actualizar ${PRODUCT_NAME}. Libera al menos $R9 MB en esta unidad y vuelve a intentarlo."
  LangString openBotUpdateSpace 2052 "驱动器 $R8 上的可用空间不足，无法更新 ${PRODUCT_NAME}。请在此驱动器上至少释放 $R9 MB，然后重试。"
  LangString openBotUpdateSpace 1028 "磁碟機 $R8 上的可用空間不足，無法更新 ${PRODUCT_NAME}。請在此磁碟機上至少釋放 $R9 MB，然後再試一次。"
  LangString openBotUpdateSpace 1041 "ドライブ $R8 の空き容量が不足しているため、${PRODUCT_NAME} を更新できません。このドライブで $R9 MB 以上の空き容量を確保してから、もう一度お試しください。"
  LangString openBotUpdateSpace 1042 "드라이브 $R8 의 여유 공간이 부족하여 ${PRODUCT_NAME} 을(를) 업데이트할 수 없습니다. 이 드라이브에서 $R9 MB 이상을 확보한 후 다시 시도하세요."
  LangString openBotUpdateSpace 1040 "Lo spazio libero sull'unità $R8 non è sufficiente per aggiornare ${PRODUCT_NAME}. Libera almeno $R9 MB su questa unità, quindi riprova."
  LangString openBotUpdateSpace 1043 "Er is niet genoeg vrije ruimte op station $R8 om ${PRODUCT_NAME} bij te werken. Maak ten minste $R9 MB vrij op dit station en probeer het opnieuw."
  LangString openBotUpdateSpace 1030 "Der er ikke nok ledig plads på drevet $R8 til at opdatere ${PRODUCT_NAME}. Frigør mindst $R9 MB på dette drev, og prøv derefter igen."
  LangString openBotUpdateSpace 1053 "Det finns inte tillräckligt med ledigt utrymme på enheten $R8 för att uppdatera ${PRODUCT_NAME}. Frigör minst $R9 MB på den här enheten och försök sedan igen."
  LangString openBotUpdateSpace 1044 "Det er ikke nok ledig plass på stasjonen $R8 til å oppdatere ${PRODUCT_NAME}. Frigjør minst $R9 MB på denne stasjonen, og prøv deretter på nytt."
  LangString openBotUpdateSpace 1035 "Asemalla $R8 ei ole tarpeeksi vapaata tilaa ${PRODUCT_NAME} -päivitykseen. Vapauta tältä asemalta vähintään $R9 Mt ja yritä sitten uudelleen."
  LangString openBotUpdateSpace 1049 "На диске $R8 недостаточно свободного места для обновления ${PRODUCT_NAME}. Освободите на этом диске не менее $R9 МБ и повторите попытку."
  LangString openBotUpdateSpace 2070 "Não existe espaço livre suficiente na unidade $R8 para atualizar o ${PRODUCT_NAME}. Liberte pelo menos $R9 MB nesta unidade e tente novamente."
  LangString openBotUpdateSpace 1046 "Não há espaço livre suficiente na unidade $R8 para atualizar o ${PRODUCT_NAME}. Libere pelo menos $R9 MB nesta unidade e tente novamente."
  LangString openBotUpdateSpace 1045 "Na dysku $R8 jest za mało wolnego miejsca, aby zaktualizować ${PRODUCT_NAME}. Zwolnij co najmniej $R9 MB na tym dysku, a następnie spróbuj ponownie."
  LangString openBotUpdateSpace 1058 "На диску $R8 недостатньо вільного місця для оновлення ${PRODUCT_NAME}. Звільніть на цьому диску щонайменше $R9 МБ і спробуйте ще раз."
  LangString openBotUpdateSpace 1029 "Na jednotce $R8 není dost volného místa pro aktualizaci aplikace ${PRODUCT_NAME}. Uvolněte na této jednotce alespoň $R9 MB a zkuste to znovu."
  LangString openBotUpdateSpace 1051 "Na jednotke $R8 nie je dostatok voľného miesta na aktualizáciu aplikácie ${PRODUCT_NAME}. Uvoľnite na tejto jednotke aspoň $R9 MB a skúste to znova."
  LangString openBotUpdateSpace 1038 "A(z) $R8 meghajtón nincs elég szabad hely a(z) ${PRODUCT_NAME} frissítéséhez. Szabadítson fel legalább $R9 MB helyet ezen a meghajtón, majd próbálja újra."
  LangString openBotUpdateSpace 1025 "لا توجد مساحة خالية كافية على محرك الأقراص $R8 لتحديث ${PRODUCT_NAME}. حرّر $R9 ميغابايت على الأقل على محرك الأقراص هذا، ثم حاول مرة أخرى."
  LangString openBotUpdateSpace 1055 "$R8 sürücüsünde ${PRODUCT_NAME} uygulamasını güncellemek için yeterli boş alan yok. Bu sürücüde en az $R9 MB yer açın ve yeniden deneyin."
  LangString openBotUpdateSpace 1054 "พื้นที่ว่างในไดรฟ์ $R8 ไม่เพียงพอสำหรับอัปเดต ${PRODUCT_NAME} โปรดเพิ่มพื้นที่ว่างในไดรฟ์นี้อย่างน้อย $R9 MB แล้วลองอีกครั้ง"
  LangString openBotUpdateSpace 1066 "Không đủ dung lượng trống trên ổ đĩa $R8 để cập nhật ${PRODUCT_NAME}. Hãy giải phóng ít nhất $R9 MB trên ổ đĩa này, sau đó thử lại."

  !macro openBotStopWhenTempDriveIsFull
    Exch $0
    Push $1
    Push $2
    Push $3
    Push $4
    Push $R8
    Push $R9
    System::Call 'kernel32::GetVolumePathNameW(w "$TEMP", w .r1, i ${NSIS_MAX_STRLEN}) i.r3'
    System::Call 'kernel32::GetVolumePathNameW(w "$0", w .r2, i ${NSIS_MAX_STRLEN}) i.r4'
    ${if} $3 != 0
    ${andIf} $4 != 0
    ${andIf} $1 != $2
      System::Call 'kernel32::GetDiskFreeSpaceExW(w "$TEMP", *l .r2, p 0, p 0) i.r3'
      ${if} $3 != 0
        System::Int64Op $2 / 1024
        Pop $2
        ClearErrors
        FileOpen $3 "$EXEPATH" r
        ${if} ${Errors}
          StrCpy $4 0
        ${else}
          FileSeek $3 0 END $4
          FileClose $3
        ${endIf}
        System::Int64Op $4 / 1024
        Pop $4
        !ifdef APP_64_UNPACKED_SIZE
          System::Int64Op $4 + ${APP_64_UNPACKED_SIZE}
          Pop $4
        !endif
        ClearErrors
        ReadRegDWORD $3 SHCTX "${UNINSTALL_REGISTRY_KEY}" EstimatedSize
        ${if} ${Errors}
        ${orIf} $3 == ""
          StrCpy $3 0
        ${endIf}
        System::Int64Op $3 > $4
        Pop $R9
        ${if} $R9 == 1
          StrCpy $4 $3
        ${endIf}
        System::Int64Op $2 < $4
        Pop $R9
        ${if} $R9 == 1
          System::Int64Op $4 - $2
          Pop $R9
          System::Int64Op $R9 + 1023
          Pop $R9
          System::Int64Op $R9 / 1024
          Pop $R9
          StrCpy $R8 $1
          StrCpy $3 $R8 1 -1
          ${if} $3 == "\"
            StrCpy $R8 $R8 -1
          ${endIf}
          MessageBox MB_OK|MB_ICONEXCLAMATION "$(openBotUpdateSpace)" /SD IDOK
          SetErrorLevel 2
          !insertmacro openBotStartRestoredApp
          Quit
        ${endIf}
      ${endIf}
    ${endIf}
    Pop $R9
    Pop $R8
    Pop $4
    Pop $3
    Pop $2
    Pop $1
    Pop $0
  !macroend

  LangString openBotFilesMissing 1033 "Some files of ${PRODUCT_NAME} could not be installed. Restart your computer, then run the ${PRODUCT_NAME} installer again. Your agents and chats stay in place."
  LangString openBotFilesMissing 1031 "Einige Dateien von ${PRODUCT_NAME} konnten nicht installiert werden. Starte deinen Computer neu und führe dann das Installationsprogramm von ${PRODUCT_NAME} erneut aus. Deine Agenten und Chats bleiben erhalten."
  LangString openBotFilesMissing 1036 "Certains fichiers de ${PRODUCT_NAME} n'ont pas pu être installés. Redémarrez votre ordinateur, puis relancez le programme d'installation de ${PRODUCT_NAME}. Vos agents et vos discussions sont conservés."
  LangString openBotFilesMissing 3082 "No se pudieron instalar algunos archivos de ${PRODUCT_NAME}. Reinicia el equipo y vuelve a ejecutar el instalador de ${PRODUCT_NAME}. Tus agentes y chats se conservan."
  LangString openBotFilesMissing 2052 "${PRODUCT_NAME} 的部分文件无法安装。请重启计算机，然后重新运行 ${PRODUCT_NAME} 安装程序。你的智能体和聊天会保留。"
  LangString openBotFilesMissing 1028 "${PRODUCT_NAME} 的部分檔案無法安裝。請重新啟動電腦，然後再次執行 ${PRODUCT_NAME} 安裝程式。你的代理程式和聊天會保留。"
  LangString openBotFilesMissing 1041 "${PRODUCT_NAME} の一部のファイルをインストールできませんでした。コンピューターを再起動してから、${PRODUCT_NAME} のインストーラーをもう一度実行してください。エージェントとチャットはそのまま残ります。"
  LangString openBotFilesMissing 1042 "${PRODUCT_NAME} 의 일부 파일을 설치하지 못했습니다. 컴퓨터를 다시 시작한 후 ${PRODUCT_NAME} 설치 프로그램을 다시 실행하세요. 에이전트와 채팅은 그대로 유지됩니다."
  LangString openBotFilesMissing 1040 "Non è stato possibile installare alcuni file di ${PRODUCT_NAME}. Riavvia il computer, quindi esegui di nuovo il programma di installazione di ${PRODUCT_NAME}. I tuoi agenti e le tue chat restano al loro posto."
  LangString openBotFilesMissing 1043 "Sommige bestanden van ${PRODUCT_NAME} konden niet worden geïnstalleerd. Start je computer opnieuw op en voer het installatieprogramma van ${PRODUCT_NAME} daarna opnieuw uit. Je agents en chats blijven behouden."
  LangString openBotFilesMissing 1030 "Nogle filer i ${PRODUCT_NAME} kunne ikke installeres. Genstart computeren, og kør derefter installationsprogrammet til ${PRODUCT_NAME} igen. Dine agenter og chats bevares."
  LangString openBotFilesMissing 1053 "Vissa filer i ${PRODUCT_NAME} kunde inte installeras. Starta om datorn och kör sedan installationsprogrammet för ${PRODUCT_NAME} igen. Dina agenter och chattar finns kvar."
  LangString openBotFilesMissing 1044 "Noen filer i ${PRODUCT_NAME} kunne ikke installeres. Start datamaskinen på nytt, og kjør deretter installasjonsprogrammet for ${PRODUCT_NAME} igjen. Agentene og chattene dine beholdes."
  LangString openBotFilesMissing 1035 "Joitakin ohjelman ${PRODUCT_NAME} tiedostoja ei voitu asentaa. Käynnistä tietokone uudelleen ja suorita ohjelman ${PRODUCT_NAME} asennusohjelma sitten uudelleen. Agenttisi ja keskustelusi säilyvät."
  LangString openBotFilesMissing 1049 "Не удалось установить некоторые файлы ${PRODUCT_NAME}. Перезагрузите компьютер, затем снова запустите установщик ${PRODUCT_NAME}. Ваши агенты и чаты сохранятся."
  LangString openBotFilesMissing 2070 "Não foi possível instalar alguns ficheiros do ${PRODUCT_NAME}. Reinicie o computador e execute novamente o instalador do ${PRODUCT_NAME}. Os seus agentes e conversas mantêm-se."
  LangString openBotFilesMissing 1046 "Não foi possível instalar alguns arquivos do ${PRODUCT_NAME}. Reinicie o computador e execute o instalador do ${PRODUCT_NAME} novamente. Seus agentes e conversas são mantidos."
  LangString openBotFilesMissing 1045 "Nie udało się zainstalować niektórych plików ${PRODUCT_NAME}. Uruchom ponownie komputer, a następnie jeszcze raz uruchom instalator ${PRODUCT_NAME}. Twoi agenci i czaty pozostaną na miejscu."
  LangString openBotFilesMissing 1058 "Не вдалося встановити деякі файли ${PRODUCT_NAME}. Перезавантажте комп’ютер, а потім знову запустіть інсталятор ${PRODUCT_NAME}. Ваші агенти й чати збережуться."
  LangString openBotFilesMissing 1029 "Některé soubory aplikace ${PRODUCT_NAME} se nepodařilo nainstalovat. Restartujte počítač a potom znovu spusťte instalátor aplikace ${PRODUCT_NAME}. Vaši agenti a chaty zůstanou zachovány."
  LangString openBotFilesMissing 1051 "Niektoré súbory aplikácie ${PRODUCT_NAME} sa nepodarilo nainštalovať. Reštartujte počítač a potom znova spustite inštalátor aplikácie ${PRODUCT_NAME}. Vaši agenti a chaty zostanú zachované."
  LangString openBotFilesMissing 1038 "A(z) ${PRODUCT_NAME} néhány fájlját nem sikerült telepíteni. Indítsa újra a számítógépet, majd futtassa újra a(z) ${PRODUCT_NAME} telepítőjét. Az ügynökei és a csevegései megmaradnak."
  LangString openBotFilesMissing 1025 "تعذّر تثبيت بعض ملفات ${PRODUCT_NAME}. أعد تشغيل الكمبيوتر، ثم شغّل مثبّت ${PRODUCT_NAME} مرة أخرى. سيبقى وكلاؤك ومحادثاتك كما هي."
  LangString openBotFilesMissing 1055 "${PRODUCT_NAME} uygulamasının bazı dosyaları yüklenemedi. Bilgisayarınızı yeniden başlatın, ardından ${PRODUCT_NAME} yükleyicisini yeniden çalıştırın. Ajanlarınız ve sohbetleriniz korunur."
  LangString openBotFilesMissing 1054 "ติดตั้งไฟล์บางส่วนของ ${PRODUCT_NAME} ไม่ได้ โปรดรีสตาร์ทคอมพิวเตอร์ แล้วเรียกใช้ตัวติดตั้ง ${PRODUCT_NAME} อีกครั้ง เอเจนต์และแชตของคุณจะยังอยู่"
  LangString openBotFilesMissing 1066 "Không thể cài đặt một số tệp của ${PRODUCT_NAME}. Hãy khởi động lại máy tính, sau đó chạy lại trình cài đặt ${PRODUCT_NAME}. Các tác nhân và cuộc trò chuyện của bạn vẫn được giữ nguyên."

  !include LogicLib.nsh

  Var openBotFilesAreMissing

  Function openBotFileSize
    Exch $0
    Push $1
    Push $2
    System::Alloc 36
    Pop $1
    System::Call 'kernel32::GetFileAttributesExW(w r0, i 0, p r1) i.r2'
    StrCpy $0 ""
    ${if} $2 != 0
      System::Call '*$1(i, i, i, i, i, i, i, i.r2, i.r0)'
      StrCpy $0 "$2:$0"
    ${endIf}
    System::Free $1
    Pop $2
    Pop $1
    Exch $0
  FunctionEnd

  Function openBotFirstMissingFile
    Exch $0
    Push $1
    Push $2
    Push $3
    Push $4
    StrCpy $3 ""
    FindFirst $1 $2 "$PLUGINSDIR\7z-out$0\*.*"
    ${doWhile} $2 != ""
      ${if} $2 != "."
      ${andIf} $2 != ".."
        ${if} ${FileExists} "$PLUGINSDIR\7z-out$0\$2\*.*"
          Push "$0\$2"
          Call openBotFirstMissingFile
          Pop $3
        ${else}
          Push "$PLUGINSDIR\7z-out$0\$2"
          Call openBotFileSize
          Pop $3
          Push "$INSTDIR$0\$2"
          Call openBotFileSize
          Pop $4
          ${if} $3 == $4
            StrCpy $3 ""
          ${else}
            StrCpy $3 "$0\$2"
          ${endIf}
        ${endIf}
        ${if} $3 != ""
          ${exitDo}
        ${endIf}
      ${endIf}
      FindNext $1 $2
    ${loop}
    FindClose $1
    StrCpy $0 $3
    Pop $4
    Pop $3
    Pop $2
    Pop $1
    Exch $0
  FunctionEnd

  !macro openBotFindMissingFile OUT
    Push ""
    Call openBotFirstMissingFile
    Pop ${OUT}
    ${if} ${OUT} == ""
      ${GetSize} "$INSTDIR" "/S=0K" $1 $2 $3
      IntOp $1 $1 + 1
      ${if} $1 < ${APP_64_UNPACKED_SIZE}
        StrCpy ${OUT} "$INSTDIR"
      ${endIf}
    ${endIf}
  !macroend

  !macro openBotCompleteInstalledFiles
    Push $0
    Push $1
    Push $2
    Push $3
    SetOutPath $INSTDIR
    !insertmacro openBotFindMissingFile $0
    ${if} $0 != ""
      ${if} $0 == $INSTDIR
        RMDir /r "$PLUGINSDIR\7z-out"
      ${endIf}
      Nsis7z::Extract "$PLUGINSDIR\app-$packageArch.7z"
      !insertmacro openBotFindMissingFile $0
      ${if} $0 != ""
        StrCpy $openBotFilesAreMissing "1"
        SetErrorLevel 2
      ${endIf}
    ${endIf}
    ClearErrors
    Pop $3
    Pop $2
    Pop $1
    Pop $0
  !macroend

  ; The installer runs this check before it removes the earlier version. It is the default check.
  ; When the registry names a folder with user data, the update closes the app there, so the check
  ; looks for the earlier OpenBot.exe only: a match on the folder would also stop the programs that
  ; agents run from their workspaces. Then the registry no longer names that installation, so
  ; `uninstallOldVersion` does not run its uninstaller. The uninstaller keeps the default check.
  !macro customCheckAppRunning
    !insertmacro IS_POWERSHELL_AVAILABLE
    ${if} $openBotRegisteredInDataFolder == "1"
    ${andIf} $openBotDataFolderInstall != ""
      Push $INSTDIR
      StrCpy $INSTDIR "$openBotDataFolderInstall\${APP_EXECUTABLE_FILENAME}"
    ${endIf}
    !insertmacro _CHECK_APP_RUNNING
    ${if} $openBotRegisteredInDataFolder == "1"
      ${if} $openBotDataFolderInstall != ""
        Pop $INSTDIR
      ${endIf}
      DeleteRegKey SHCTX "${UNINSTALL_REGISTRY_KEY}"
      !ifdef UNINSTALL_REGISTRY_KEY_2
        DeleteRegKey SHCTX "${UNINSTALL_REGISTRY_KEY_2}"
      !endif
      DeleteRegValue SHCTX "${INSTALL_REGISTRY_KEY}" InstallLocation
    ${endIf}
  !macroend

  ; electron-builder includes these for the default check only, and that check needs them.
  !include "getProcessInfo.nsh"
  Var pid
!endif

; After the new copy is installed, delete the earlier app from the folder with user data.
!macro openBotRemoveAppFromDataFolder
  ${if} $openBotDataFolderInstall != ""
    !insertmacro openBotRemoveAppFiles $openBotDataFolderInstall
  ${endIf}
!macroend

; An installation in the default folder whose registry entry is gone, for example after an update
; that stopped, is installed again in an OpenBot subfolder (`openBotSafeInstallDirectory`). The
; earlier copy stays in the default folder, often with files missing, and no update reaches it. Its
; login item and shortcuts then open a copy that fails at start. Delete its app files. Only this
; user has the default folder, and it holds only OpenBot.
!macro openBotRemoveAppAboveInstallDirectory
  ${if} $INSTDIR == "$LocalAppData\Programs\${APP_FILENAME}\${APP_FILENAME}"
  ${andIf} ${FileExists} "$LocalAppData\Programs\${APP_FILENAME}\${APP_EXECUTABLE_FILENAME}"
    !insertmacro openBotRemoveAppFiles "$LocalAppData\Programs\${APP_FILENAME}"
  ${endIf}
!macroend

; Only the files and folders that an OpenBot installation has are deleted from FOLDER, so the agent
; folders stay. A file that Windows still holds stays too; it does not stop the update. The login
; item names the executable (`src/main/login-item.ts`), and Electron calls it by the AppUserModelId:
; point it at the new copy, or OpenBot no longer opens at sign-in.
!macro openBotRemoveAppFiles FOLDER
  Push $0
  Push $1
  Push $2
  StrCpy $0 ${FOLDER}
  ReadRegStr $1 HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "${APP_ID}"
  ${StrContains} $2 "$0\${APP_EXECUTABLE_FILENAME}" $1
  ${if} $2 != ""
    WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "${APP_ID}" '"$appExe"'
  ${endIf}
  Delete "$0\${APP_EXECUTABLE_FILENAME}"
  Delete "$0\${UNINSTALL_FILENAME}"
  Delete "$0\uninstallerIcon.ico"
  Delete "$0\chrome_100_percent.pak"
  Delete "$0\chrome_200_percent.pak"
  Delete "$0\resources.pak"
  Delete "$0\d3dcompiler_47.dll"
  Delete "$0\dxcompiler.dll"
  Delete "$0\dxil.dll"
  Delete "$0\ffmpeg.dll"
  Delete "$0\libEGL.dll"
  Delete "$0\libGLESv2.dll"
  Delete "$0\vk_swiftshader.dll"
  Delete "$0\vk_swiftshader_icd.json"
  Delete "$0\vulkan-1.dll"
  Delete "$0\icudtl.dat"
  Delete "$0\snapshot_blob.bin"
  Delete "$0\v8_context_snapshot.bin"
  Delete "$0\LICENSE.electron.txt"
  Delete "$0\LICENSES.chromium.html"
  RMDir /r "$0\locales"
  RMDir /r "$0\resources"
  Pop $2
  Pop $1
  Pop $0
!macroend

; An update runs the old uninstaller first. Keep the key then, so that links work during the update.
; Delete the key only when it still opens this copy. Another copy can own it now.
!macro customUnInstall
  ${ifNot} ${isUpdated}
    Push $0
    ReadRegStr $0 SHCTX "Software\Classes\openbot\shell\open\command" ""
    ${if} $0 == '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%1"'
      DeleteRegKey SHCTX "Software\Classes\openbot"
    ${endIf}
    Pop $0
  ${endIf}
!macroend

; OpenBot installs for the current user only. The application writes the openbot:// key in HKCU at
; each start, and an update finds only one installation. This skips the "All users" page.
!macro customInstallMode
  StrCpy $isForceCurrentInstall "1"
!macroend

; The app starts an update visibly (`src/main/update-service.ts`), so the user sees the progress page
; until the new version opens. An update skips every other page; the earlier uninstaller deletes
; OpenBot.exe before the new files are copied, and a silent update gave no sign of that. This is the
; default finish page of the assisted installer, but in an update it opens the app at once and skips
; the page, which also closes the installer. The installer opens the app by itself only in a silent run.
!macro customFinishPage
  Function StartApp
    ${if} ${isUpdated}
      StrCpy $1 "--updated"
    ${else}
      StrCpy $1 ""
    ${endif}
    ${StdUtils.ExecShellAsUser} $0 "$launchLink" "open" "$1"
    !insertmacro openBotStartWhenShellFails $0 "$appExe" "$1"
  FunctionEnd

  Function openBotSkipFinishPageInUpdate
    ${if} ${isUpdated}
      ${if} ${isForceRun}
      ${andIf} $openBotFilesAreMissing != "1"
        ; Otherwise the app window opens behind the installer window.
        HideWindow
        Call StartApp
      ${endIf}
      Abort
    ${endIf}
  FunctionEnd

  Function openBotDisableBack
    GetDlgItem $0 $HWNDPARENT 3
    EnableWindow $0 0
  FunctionEnd

  Function openBotLeaveFilesMissingPage
    ${NSD_KillTimer} openBotLeaveFilesMissingPage
    SendMessage $HWNDPARENT ${WM_COMMAND} 1 0
  FunctionEnd

  Function openBotFilesMissingPage
    ${if} $openBotFilesAreMissing != "1"
      Abort
    ${endIf}
    ${if} ${isUpdated}
    ${andIf} ${isForceRun}
      Call StartApp
    ${endIf}
    !insertmacro MUI_HEADER_TEXT "$(^Name)" ""
    nsDialogs::Create 1018
    Pop $0
    ${NSD_CreateLabel} 0 0 100% 100% "$(openBotFilesMissing)"
    Pop $0
    Call openBotDisableBack
    GetDlgItem $0 $HWNDPARENT 2
    EnableWindow $0 0
    ${if} ${isUpdated}
      GetDlgItem $0 $HWNDPARENT 1
      SendMessage $0 ${WM_SETTEXT} 0 "STR:$(^CloseBtn)"
      System::Call 'user32::SetWindowPos(p $HWNDPARENT, p -1, i 0, i 0, i 0, i 0, i 3)'
      ${NSD_CreateTimer} openBotLeaveFilesMissingPage 120000
    ${endIf}
    nsDialogs::Show
  FunctionEnd

  Page custom openBotFilesMissingPage

  !define MUI_PAGE_CUSTOMFUNCTION_PRE openBotSkipFinishPageInUpdate
  !define MUI_PAGE_CUSTOMFUNCTION_SHOW openBotDisableBack
  !define MUI_FINISHPAGE_RUN
  !define MUI_FINISHPAGE_RUN_FUNCTION "StartApp"
  !insertmacro MUI_PAGE_FINISH
!macroend

; The uninstaller and each update delete the whole installation folder. electron-builder adds an
; OpenBot subfolder only when the chosen path does not contain "OpenBot", so a choice such as
; %USERPROFILE%\OpenBot (the agent workspaces) or %APPDATA%\OpenBot (the user data) would be
; deleted. Another account can also make a folder first and keep its rights on it. Use only a folder
; that does not exist or that holds this user's earlier installation. Until then, add an OpenBot
; subfolder. The app makes %USERPROFILE%\OpenBot only at its first start, so that folder can also not
; exist yet: use the default folder for it and for a folder that holds it. The page shows nothing;
; Abort skips it. In a visible update, the install mode page has set the folder from the registry
; again, so this page uses the folder that `customInit` uses for a silent update.
!macro customPageAfterChangeDir
  !include FileFunc.nsh

  Page custom openBotSafeInstallDirectory

  Function openBotSafeInstallDirectory
    Push $0
    Push $1
    ${if} ${isUpdated}
      !insertmacro openBotHoldsUserData $INSTDIR $0
      ${if} $0 == "1"
        StrCpy $INSTDIR "$LocalAppData\Programs\${APP_FILENAME}"
      ${endIf}
      Pop $1
      Pop $0
      Abort
    ${endIf}
    ReadRegStr $1 HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation
    StrCpy $0 $INSTDIR 1 -1
    ${if} $0 == "\"
      StrCpy $INSTDIR $INSTDIR -1
    ${endIf}
    ${StrContains} $0 "${APP_FILENAME}" $INSTDIR
    ${if} $0 == ""
      StrCpy $INSTDIR "$INSTDIR\${APP_FILENAME}"
    ${endIf}
    !insertmacro openBotHoldsUserData $INSTDIR $0
    ${if} $0 == "1"
      StrCpy $INSTDIR "$LocalAppData\Programs\${APP_FILENAME}"
    ${endIf}
    ${do}
      ${if} $INSTDIR == $1
        ${exitDo}
      ${endIf}
      ${DirState} "$INSTDIR" $0
      ${if} $0 == -1
        ${exitDo}
      ${endIf}
      StrCpy $INSTDIR "$INSTDIR\${APP_FILENAME}"
    ${loop}
    Pop $1
    Pop $0
    Abort
  FunctionEnd
!macroend
