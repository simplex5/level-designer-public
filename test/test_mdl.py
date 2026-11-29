import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "tools"))
import mdl  # noqa: E402

SOURCE = '''
// export material Paint(color base_color = color(1.0f, 0.0f, 0.0f))
export material Paint(
  color base_color = color(0.1f, 0.2f, 0.3f) [[ ::anno::description("a, (b) // c") ]],
  color flakes_tint = color(0.9f),
  float roughness = 0.4f [[ ::anno::hard_range(0.f, 1.f) ]],
  uniform texture_2d diffuse_texture = texture_2d()
) = let { bsdf x = y; } in material(surface: x);
export material Paint_Red(*)
[[ ::anno::key_words(string[]("red", ")")) ]]
 = Paint(
   base_color: color(0.5f, 0.0f, 0.0f), // base_color: color(9)
   flakes_tint: color(0.1f, 0.1f, 0.1f)
);
export material Copper(*) = ::OmniPBR::OmniPBR(
  diffuse_color_constant: color(0.200000003f, 0.2f, 0.2f),
  diffuse_texture: texture_2d("./c/base.png" /* tag 1 */, ::tex::gamma_srgb), metallic_constant: 0.f,
  enable_ORM_texture: true, ORM_texture: texture_2d("./c/orm.png"));
export material Brushed_Steel(float roughness = 0.18f, float brightness = .5f) = let { } in material();
'''


class Mdl(unittest.TestCase):
    def look(self, name, folder=""):
        return mdl.look(mdl.parameters(SOURCE, name), name, folder)

    def test_defaults_and_presets(self):
        self.assertEqual(self.look("Paint")["color"], (0.1, 0.2, 0.3))
        red = self.look("Paint_Red")
        self.assertEqual((red["color"], red["roughness"], red["metallic"], red["how"]), ((0.5, 0, 0), 0.4, 0, "stated"))

    def test_textures_when_they_exist(self):
        with tempfile.TemporaryDirectory() as d:
            os.mkdir(os.path.join(d, "c"))
            open(os.path.join(d, "c", "base.png"), "w").close()
            got = self.look("Copper", d)
            self.assertEqual((list(got["textures"]), got["how"]), (["color"], "texture"))

    def test_missing_texture_on_a_named_metal(self):
        got = self.look("Copper", "nowhere")
        self.assertEqual((got["metallic"], got["how"]), (1.0, "metal guessed from the name"))

    def test_metal_with_no_stated_color(self):
        got = self.look("Brushed_Steel")
        self.assertEqual((got["metallic"], got["roughness"]), (1.0, 0.18))

    def test_unknown_is_reported(self):
        self.assertEqual(self.look("Nothing")["how"], "unknown, gray")
        self.assertEqual(mdl.look(mdl.parameters("", "OmniPBR"), "OmniPBR")["color"], (0.2, 0.2, 0.2))


if __name__ == "__main__":
    unittest.main()
