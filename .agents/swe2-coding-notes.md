# SWE-2 Coding Notes

Notes for myself (the SWE coding model) on how to write and run code in this environment.

## Scripting language

- **Do NOT write or run Python.** Python is not wanted in this environment.
- **Write Node.js code** for any scripting / helper / probe code.
- Node.js is available on this machine:

```powershell
PS C:\Users\krizs> node.exe -v
v22.23.4
```

- Node is managed by nvm4w: `C:\nvm4w\nodejs\node.exe` (v22.23.4 active, v24.22.1 also installed). `node` works directly in PowerShell.

## PowerShell specifics

- `npm.ps1` / `npx.ps1` are blocked by PowerShell execution policy — always use `npm.cmd` / `npx.cmd` instead.
