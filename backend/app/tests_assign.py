import json
from datetime import timedelta

from django.test import TestCase
from django.utils import timezone

from .models import AuditLog, Company, Placement, User


class AssignStudentTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        today = timezone.localdate()
        mk = lambda n, role, **kw: User.objects.create_user(n, f"{n}@x.com", "Pass12345!", role=role, **kw)
        cls.adv, cls.adv2 = mk("adv", "ADVISOR"), mk("adv2", "ADVISOR")
        cls.new1 = mk("new1", "STUDENT", first_name="Nina", last_name="Lopez")
        cls.new2 = mk("new2", "STUDENT")
        cls.taken = mk("taken", "STUDENT")
        cls.inactive = mk("inactive", "STUDENT")
        cls.inactive.is_active = False
        cls.inactive.save()
        cls.company = Company.objects.create(name="Acme")
        Placement.objects.create(student=cls.taken, advisor=cls.adv2, company=cls.company,
                                 start_date=today, end_date=today + timedelta(days=30))
        cls.today = today

    def setUp(self):
        self.client.force_login(self.adv)

    def payload(self, student, **over):
        base = {"student_id": student.id, "company_id": self.company.id, "company_name": "", "supervisor_name": "Mr. Cruz",
                "required_hours": 300, "start_date": self.today.isoformat(), "end_date": (self.today + timedelta(days=84)).isoformat()}
        base.update(over)
        return base

    def assign(self, payload):
        return self.client.post("/api/advisor/assign/", data=json.dumps(payload), content_type="application/json")

    # ---- list
    def test_unassigned_lists_only_available_students(self):
        data = self.client.get("/api/advisor/unassigned/").json()
        self.assertEqual({s["username"] for s in data["students"]}, {"new1", "new2"})
        self.assertEqual([c["name"] for c in data["companies"]], ["Acme"])

    def test_students_and_anonymous_are_blocked(self):
        self.client.force_login(self.new1)
        self.assertEqual(self.client.get("/api/advisor/unassigned/").status_code, 403)
        self.assertEqual(self.assign(self.payload(self.new2)).status_code, 403)
        self.client.logout()
        self.assertEqual(self.client.get("/api/advisor/unassigned/").status_code, 401)

    # ---- assigning
    def test_assign_creates_placement_for_this_advisor(self):
        r = self.assign(self.payload(self.new1, advisor_id=self.adv2.id))      # spoofed advisor_id must be ignored
        self.assertEqual(r.status_code, 201)
        p = Placement.objects.get(student=self.new1)
        self.assertEqual((p.advisor, p.company, p.supervisor_name, p.required_hours), (self.adv, self.company, "Mr. Cruz", 300))
        self.assertTrue(AuditLog.objects.filter(action="ASSIGN_STUDENT", actor=self.adv, detail="new1 -> Acme").exists())
        usernames = {s["username"] for s in self.client.get("/api/advisor/unassigned/").json()["students"]}
        self.assertNotIn("new1", usernames)
        trainees = {t["username"] for t in self.client.get("/api/advisor/trainees/").json()["trainees"]}
        self.assertIn("new1", trainees)

    def test_new_company_is_created_and_reused_case_insensitively(self):
        r = self.assign(self.payload(self.new1, company_id=None, company_name="Globex Corp"))
        self.assertEqual(r.status_code, 201)
        self.assertTrue(Company.objects.filter(name="Globex Corp").exists())
        r = self.assign(self.payload(self.new2, company_id=None, company_name="globex corp"))
        self.assertEqual(r.status_code, 201)
        self.assertEqual(Company.objects.filter(name__iexact="globex corp").count(), 1)

    def test_cannot_assign_an_already_assigned_student(self):
        self.assertEqual(self.assign(self.payload(self.taken)).status_code, 400)
        self.assertEqual(self.assign(self.payload(self.new1)).status_code, 201)
        r = self.assign(self.payload(self.new1))                                # second advisor/click
        self.assertEqual(r.status_code, 400)
        self.assertIn("student_id", r.json()["errors"])
        self.assertEqual(Placement.objects.filter(student=self.new1).count(), 1)

    def test_only_active_students_can_be_assigned(self):
        for user in (self.inactive, self.adv2):
            r = self.assign(self.payload(user))
            self.assertEqual(r.status_code, 400)
            self.assertIn("student_id", r.json()["errors"])

    # ---- validation
    def test_validation_errors(self):
        bad_end = self.assign(self.payload(self.new1, end_date=(self.today - timedelta(days=1)).isoformat()))
        self.assertIn("end_date", bad_end.json()["errors"])
        no_company = self.assign(self.payload(self.new1, company_id=None, company_name="  "))
        self.assertIn("company_id", no_company.json()["errors"])
        unknown_company = self.assign(self.payload(self.new1, company_id=99999))
        self.assertIn("company_id", unknown_company.json()["errors"])
        zero_hours = self.assign(self.payload(self.new1, required_hours=0))
        self.assertIn("required_hours", zero_hours.json()["errors"])
        too_many = self.assign(self.payload(self.new1, required_hours=5000))
        self.assertIn("required_hours", too_many.json()["errors"])
        self.assertFalse(Placement.objects.filter(student=self.new1).exists())

    def test_bad_json_and_method(self):
        r = self.client.post("/api/advisor/assign/", data="nope", content_type="application/json")
        self.assertEqual(r.status_code, 400)
        self.assertEqual(self.client.get("/api/advisor/assign/").status_code, 405)

    def test_dashboard_contains_assign_form(self):
        self.assertContains(self.client.get("/advisor/dashboard/"), 'id="assign-form"')
