from vocab.lexicon import article, conjugation


def test_article():
    assert article("casa", "f") == "la"
    assert article("agua", "f") == "el"      # stressed a-
    assert article("día", "m") == "el"
    assert article("estudiante", "m or f") == "el, la"
    assert article("x", None) == ""


def test_conjugation_skips_vos_and_picks_persons():
    forms = [{"form": f, "tags": t, "source": "conjugation"} for f, t in [
        ("tengo", ["first-person", "indicative", "present", "singular"]),
        ("tenés", ["indicative", "present", "second-person", "singular", "vos-form"]),
        ("tienes", ["indicative", "present", "second-person", "singular"]),
        ("tiene", ["indicative", "present", "singular", "third-person"]),
        ("teniendo", ["gerund"]),
        ("tenido", ["masculine", "participle", "past", "singular"]),
        ("ten", ["imperative", "second-person", "singular"]),
        ("no tengas", ["imperative", "negative", "second-person", "singular"]),
    ]]
    c = conjugation(forms)
    assert c["pres"][:3] == ["tengo", "tienes", "tiene"]
    assert c["imp"][1] == "ten"
    assert c["ger"] == "teniendo" and c["part"] == "tenido"
    assert conjugation([]) is None
