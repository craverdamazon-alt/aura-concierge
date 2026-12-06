Set WshShell = CreateObject("WScript.Shell")
WshShell.CurrentDirectory = "C:\AGTEST"
WshShell.Run """C:\AGTEST\scripts\run-aura.cmd""", 0, False
