; 自定义 NSIS 脚本
; 功能：1) 安装/卸载前自动关闭正在运行的程序，解决文件占用导致无法更新
;       2) 允许低版本覆盖高版本安装（降级安装）

; ===== 允许降级安装 =====
!define ALLOWDOWNGRADE 1

; ===== 安装初始化：关闭运行中的程序 + 降级覆盖支持 =====
!macro customInit
  ; 强制关闭正在运行的作家助手，避免文件占用导致安装/更新失败
  ; taskkill 返回非零（进程不存在）不影响安装流程
  nsExec::ExecToLog 'taskkill /F /IM "作家助手.exe" /T'
  Pop $R0
  ${If} $R0 == 0
    DetailPrint "已关闭正在运行的作家助手，等待文件句柄释放..."
    Sleep 800
  ${EndIf}

  ; 读取当前安装版本的注册表键，打印日志便于排查
  ReadRegStr $0 HKCU "Software\${APP_FILENAME}" "Version"
  ReadRegStr $1 HKLM "Software\${APP_FILENAME}" "Version"
  ${If} $0 != ""
    DetailPrint "已安装版本 (HKCU): $0，允许降级覆盖"
  ${ElseIf} $1 != ""
    DetailPrint "已安装版本 (HKLM): $1，允许降级覆盖"
  ${EndIf}

  ; 清空版本比较依赖的 DisplayVersion，绕过降级拦截
  ; 不删除整个键（避免影响卸载），只清版本字段
  ${If} $0 != ""
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\${APP_ID}" "DisplayVersion"
  ${EndIf}
  ${If} $1 != ""
    DeleteRegValue HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\${APP_ID}" "DisplayVersion"
  ${EndIf}
!macroend

; ===== 卸载前：关闭正在运行的程序 =====
!macro customUnInstall
  nsExec::ExecToLog 'taskkill /F /IM "作家助手.exe" /T'
  Pop $R0
!macroend
