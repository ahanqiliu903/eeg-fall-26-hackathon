"""Revision-specific build errors for the service and editor."""

from ..contracts import BuildDiagnostic, DesignRevision


class CompileError(ValueError):
    def __init__(self, diagnostics: list[BuildDiagnostic]):
        self.diagnostics = diagnostics
        super().__init__("; ".join(issue.message for issue in diagnostics))


def issue(design: DesignRevision, code: str, message: str, *, road_id: str | None = None,
          location: list[float] | None = None, severity: str = "error") -> BuildDiagnostic:
    details = {}
    if road_id is not None:
        details["roadId"] = road_id
    if location is not None:
        details["location"] = location
    return BuildDiagnostic(code=code, severity=severity, message=message[:2048],
                           revisionId=design.revisionId, **details)
