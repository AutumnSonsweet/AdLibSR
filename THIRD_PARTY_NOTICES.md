# Third-party notices

The code of this project is under the MIT license in `LICENSE`. It contains no code from other
projects except the piece below.

## Pictures on the page

Each was made smaller to serve as a low-resolution input, then enlarged 4 times by bicubic
interpolation and by this project, and cropped; `scripts/figures.ts` does all of it from the
originals. All are CC0 1.0, via Wikimedia Commons.

- `public/figures/street.webp` and `public/figures/method-*.webp`: reduced to 384×216, from "Red
  taxi hong kong street (Unsplash)" by Redd Angelo
  (<https://commons.wikimedia.org/wiki/File:Red_taxi_hong_kong_street_(Unsplash).jpg>).
- `public/figures/signs-*.webp`: a band across the middle reduced to 320×192, from "HK SW 上環 Sheung
  Wan 急庇利街 Cleverly Street shop signs January 2024 R12S 01" by SWsky6C15DZTLia
  (<https://commons.wikimedia.org/wiki/File:HK_SW_%E4%B8%8A%E7%92%B0_Sheung_Wan_%E6%80%A5%E5%BA%87%E5%88%A9%E8%A1%97_Cleverly_Street_shop_signs_January_2024_R12S_01.jpg>).
- `public/figures/listings-*.webp`: two thirds of the window display cropped and reduced to 320×240,
  from "HK WC Wan Chai Johnston Road shop real estate agent window display signs June 2024 R12S" by
  PASMN Taofuyueem
  (<https://commons.wikimedia.org/wiki/File:HK_WC_Wan_Chai_Johnston_Road_shop_real_estate_agent_window_display_signs_June_2024_R12S.jpg>).
- `public/figures/mosaic-*.webp`: the upper part cropped and reduced to 320×240, and one character
  of the blue sign pixelated, from "HK SW 上環 Sheung Wan 急庇利街 Cleverly Street shop signs January 2024
  R12S 01" by SWsky6C15DZTLia
  (<https://commons.wikimedia.org/wiki/File:HK_SW_%E4%B8%8A%E7%92%B0_Sheung_Wan_%E6%80%A5%E5%BA%87%E5%88%A9%E8%A1%97_Cleverly_Street_shop_signs_January_2024_R12S_01.jpg>).
- `public/figures/cat-*.webp`: reduced to 360×240, from "Tabby cat-3337027" by pasja1000
  (<https://commons.wikimedia.org/wiki/File:Tabby_cat-3337027.jpg>).
- `public/figures/meadow-*.webp`: reduced to 360×240, from "Golden meadow in the mountains
  (Unsplash)" by Keghan Crossland
  (<https://commons.wikimedia.org/wiki/File:Golden_meadow_in_the_mountains_(Unsplash).jpg>).
- `public/figures/anime-*.webp`: the head cropped, laid on light blue and reduced to 256×256, from
  "Anime girl publicdomainq" by oksmith
  (<https://commons.wikimedia.org/wiki/File:Anime_girl_publicdomainq.png>).
- `public/figures/akihabara*.webp`: the sample images below, made small for the example buttons.

## Sample image

- `public/samples/akihabara.png` and `public/samples/akihabara-mosaic.png`: reduced to 320×212
  (the second with part of it pixelated) from "Shop signs flood in Akihabara" by guillermo
  gavilla, CC0 1.0, via Wikimedia Commons
  (<https://commons.wikimedia.org/wiki/File:Shop_signs_flood_in_Akihabara_(2016-05-21_05.19_by_guillermo_gavilla_@Pixabay_1424672).jpg>).

## lowbias32 integer hash

- `hashu()` in `src/engine/glsl/lib.ts`: the "lowbias32" hash by Chris Wellons, from
  <https://github.com/skeeto/hash-prospector>, released into the public domain.
