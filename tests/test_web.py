import tempfile
import unittest
from pathlib import Path

from roster.web import create_app


class BrowserRoutesTests(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.addCleanup(self.folder.cleanup)
        self.path = Path(self.folder.name, "site.db")
        self.app = create_app(self.path)
        self.app.testing = True
        self.client = self.app.test_client()

    def post_form(self, url, **fields):
        self.client.get("/")
        with self.client.session_transaction() as session:
            token = session["csrf_token"]
        return self.client.post(url, data={"csrf_token": token, **fields}, follow_redirects=True)

    def test_first_visit_and_generate(self):
        response = self.client.get("/")
        self.assertIn("Generate your first roster", response.text)
        self.assertIn('value="2026-11"', response.text)
        self.assertIn("Try an example", response.text)
        generated = self.post_form("/generate", month="2026-11")
        self.assertEqual(generated.status_code, 200)
        for text in ("Roster generated for November 2026", "Tuesday, November 17", "All required work is covered",
                     "Priya Sharma", "View the whole month for these employees"):
            self.assertIn(text, generated.text)

    def test_filters_and_saved_draft_across_app_restart(self):
        self.post_form("/generate", month="2026-11")
        restarted = create_app(self.path).test_client()
        response = restarted.get("/?month=2026-11&date=2026-11-21&brand=b01&pod=pod-1&coverage=closed")
        self.assertIn("Saturday, November 21", response.text)
        self.assertIn("Returns", response.text)
        self.assertIn("Pod lead", response.text)
        self.assertNotIn('<span class="row-title">Tara Bhat</span>', response.text)
        self.assertNotIn('<span class="row-title">Customer messages</span>', response.text)
        self.assertIn("Saved draft", self.post_form("/view-month", month="2026-11").text)
        self.assertIn("Generate your first roster", self.post_form("/view-month", month="2026-12").text)

    def test_invalid_month_and_cross_site_form_are_rejected(self):
        self.assertEqual(self.client.post("/generate", data={"month": "2026-11"}).status_code, 400)
        self.assertIn("Choose a valid month", self.post_form("/generate", month="2026-13").text)
        self.assertEqual(self.client.get("/", headers={"Host": "other.example"}).status_code, 400)

    def test_example_records_and_clears_leave_in_the_browser_workflow(self):
        self.post_form("/generate", month="2026-11")
        page = self.client.get("/?month=2026-11&date=2026-11-17&employee=e01")
        self.assertIn('<option value="e01" selected>Priya Sharma</option>', page.text)
        fields = {"month": "2026-11", "day": "2026-11-17", "employee": "e01"}
        saved = self.post_form("/availability", kind="leave", **fields)
        self.assertIn("Saved approved leave for Priya Sharma.", saved.text)
        self.assertIn("2 staffing gaps remain for this day.", saved.text)
        self.assertEqual(saved.text.count("Priya Sharma · Approved leave"), 3)
        self.assertIn("Review first gap", saved.text)
        cleared = self.post_form("/availability", kind="clear", **fields)
        self.assertIn("Cleared the recorded absence for Priya Sharma.", cleared.text)
        self.assertIn("2 resolved.", cleared.text)
        self.assertNotIn("Review first gap", cleared.text)
