from PyInstaller.utils.hooks import collect_dynamic_libs, copy_metadata


app_data = [
    ("roster/sample_data.json", "roster"),
    ("roster/templates", "roster/templates"),
    ("roster/static", "roster/static"),
]
for package in ("Flask", "ortools", "waitress"):
    app_data.extend(copy_metadata(package, recursive=True))

analysis = Analysis(
    ["windows_launcher.py"],
    binaries=collect_dynamic_libs("ortools"),
    datas=app_data,
)
archive = PYZ(analysis.pure)
launcher = EXE(
    archive,
    analysis.scripts,
    [],
    exclude_binaries=True,
    name="Start Smart Roster",
    console=True,
    upx=False,
)
app = COLLECT(
    launcher,
    analysis.binaries,
    analysis.datas,
    name="Smart Roster",
    upx=False,
)
