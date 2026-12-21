LineWeb Dev CLI 安装包

安装
1. 解压到任意目录，保持 install.bat、install.ps1、lineweb.exe 在同一目录。
2. 双击 install.bat。程序会安装到 %LOCALAPPDATA%\LineWeb\bin，写入用户 PATH，
   并在当前 PATH 已有的用户目录放一个 lineweb.cmd 转发，所以通常不用重启终端。
3. 打开终端输入 lineweb version 验证；首次使用执行 lineweb login 登录。

卸载
双击 uninstall.bat（不会删除登录凭据 %USERPROFILE%\.lineweb\auth.json）。

说明
- 不需要管理员权限，不修改系统级 PATH。
- lineweb.exe 未做数字签名，Windows SmartScreen 可能提示"未知发布者"，选择"仍要运行"。
- 手动安装：powershell -ExecutionPolicy Bypass -File install.ps1
