# Обновление базы камер 9 декабря 2026 г.

Встроенная база `2026.12.9.1` содержит 15 270 исходных позиций. После подключения российского OSM-слоя на устройстве получится 23 912 позиций с уникальными идентификаторами источников. Слой OpenStreetMap по Московской области вырос с 1 366 до 1 369 по сравнению со срезом 17 ноября. Сопоставление выполнено по идентификаторам узлов OSM в границах Московской области, отношение 51490. [Выгрузка области OSM France](https://download.openstreetmap.fr/extracts/russia/central_federal_district/moscow_oblast.osm.pbf), [условия ODbL](https://www.openstreetmap.org/copyright).

| Узел OSM | Что изменилось | Лимит камеры | Направление |
|---|---|---|---|
| [14391040077](https://www.openstreetmap.org/node/14391040077) | Новая камера скорости | 70 км/ч, тег `maxspeed` | Нет данных |
| [3306193247](https://www.openstreetmap.org/node/3306193247) | Новая камера скорости | Нет данных | Нет данных |
| [6409546985](https://www.openstreetmap.org/node/6409546985) | Новая камера скорости | Нет данных | Нет данных |
| [6609034693](https://www.openstreetmap.org/node/6609034693) | Координаты уточнены до 55.7968267, 37.9662953 | Без изменений | Без изменений |

Повторная сборка на том же снимке подтвердила 35 направлений проезда с точной привязкой узла камеры к дороге и 19 числовых ограничений дороги для этих подходов. Идентификаторы и геометрия подходов, углы и лимиты совпали с предыдущей версией. Лимит дороги применяется к текущему подходу только после сопоставления траектории. Для 133 узлов областного слоя OSM содержит азимут корпуса. Тип фиксации «в лицо» или «в спину» остаётся отдельным признаком. [Семантика OSM](https://wiki.openstreetmap.org/wiki/Tag:highway%3Dspeed_camera).

В отдельной выгрузке города Москвы, отношение 102269, 1 049 узлов контроля, из них 450 с числовым лимитом, 142 с азимутом корпуса и 2 с контролем светофора. Новые записи заменили 1 035 совпадающих OSM-узлов национального снимка по точному ID. Среди совпадений числовые лимиты появились у 12 узлов. Ещё 14 узлов добавились, из них 4 с лимитом и 5 с азимутом. Привязка по геометрии не подтвердила дорожные подходы для городских камер. У 11 из 14 новых OSM-узлов есть точка OpenSpeedcam на расстоянии до 60 м. При совпадении расстояния требуется проверка дороги и направления для вывода о физическом дубле. [Выгрузка города OSM France](https://download.openstreetmap.fr/extracts/russia/central_federal_district/moscow.osm.pbf), [граница Москвы](https://www.openstreetmap.org/relation/102269).

В Калужской области те же 155 размеченных узлов и пять отношений контроля. Новая запись `man_made=surveillance` осталась среди кандидатов на ручную проверку. По состоянию на 9 декабря ГИБДД отдавала тот же перечень стационарных точек от 1 октября. На калужском PBF сборщик дорожных лимитов обнаружил неполную геометрию OSM way 220991341. Предыдущий калужский слой лимитов сохранён. [Выгрузка Калужской области](https://download.openstreetmap.fr/extracts/russia/central_federal_district/kaluga_oblast.osm.pbf), [перечень ГИБДД](https://госавтоинспекция.рф/r/40).

Публичная выгрузка OpenSpeedcam от 9 декабря прошла штатный импорт в изолированном каталоге. В трёх проверенных регионах пригодных записей стало 16 634 против 16 467. По ID добавились 173 записи, исчезли 6, у 17 изменился лимит и у 57 азимут. Публичная страница проекта разрешает загрузку. Зафиксированное разрешение от 20 мая 2020 г. касается уточнения данных в OpenStreetMap. Для переиздания новой выгрузки в стороннем приложении отдельное разрешение не подтверждено, поэтому в комплекте сохранён прежний срез. [Справка OpenSpeedcam](https://openspeedcam.net/help/export), [объём разрешения](https://wiki.openstreetmap.org/wiki/RU:Россия/OpenSpeedcam).

## Контрольные суммы

| Срез OSM | Время репликации UTC | MD5 | SHA-256 |
|---|---|---|---|
| Московская область | 2026-12-09 00:09:57 | `f1c50fefdb962dca5f92198ed2861753` | `85ecf42891c193b524430a7c38edc63c60fc0d39478b6baa88a869e0d596d3e6` |
| Москва | 2026-12-09 00:11:59 | `104a5d2cb2adcf9dcbf2c500c4601de7` | `33ddb12f7aef6f78038e6ca0a8ff21a7118a854e021c38fbcfc8b7ef922addb1` |
| Калужская область | 2026-12-09 00:10:57 | `b80d69b0b8f4cebefece4322a96f619f` | `7af303a460331a5276dcc955a4dca149ee8ae0674dbde7dfb81f5316038ea788` |

В репозитории сохранены [нормализованный срез Московской области](../data/source-snapshots/moscow-osm-camera-source-2026-12-09.json) с SHA-256 `ea10f8677c065f3143167c2e8848130a0d82cb9cb2bd57750a055132d747d5b9` и [срез Москвы](../data/source-snapshots/moscow-city-osm-camera-source-2026-12-09.json) с SHA-256 `acffe1a786985835fb412f605a3b554e2bc785bc44e540ece733f649fed6459b`. SHA-256 [офлайн-каталога](../data/camera-database-2026.12.9.1.json) — `2e16906c6dca8b273743f4f9309534050ec6aeeecbde6944d3dd38d6a1df365e`. Федеральный региональный слой остаётся на срезе от 21 сентября. Обновлённые записи Москвы и Московской области имеют приоритет для совпадающих OSM-идентификаторов. Сетевые манифесты остаются на опубликованной версии до отдельной активации.

```sh
node tools/build-osm-camera-snapshot.mjs --pbf moscow_oblast.osm.pbf \
  --output-dir moscow-audit --relation 51490 --region RU-MOW \
  --source-url https://download.openstreetmap.fr/extracts/russia/central_federal_district/moscow_oblast.osm.pbf
node tools/build-moscow-osm.mjs --input moscow-audit/osm-camera-source.json --output moscow-audit/moscow-osm.json
node tools/build-moscow-road-zones.mjs moscow_oblast.osm.pbf moscow-audit/moscow-road-zones.json moscow-audit/moscow-osm.json
node tools/build-osm-camera-snapshot.mjs --pbf moscow.osm.pbf \
  --output-dir moscow-city-audit --relation 102269 --region RU-MOW \
  --source-url https://download.openstreetmap.fr/extracts/russia/central_federal_district/moscow.osm.pbf
node tools/build-moscow-osm.mjs --input moscow-city-audit/osm-camera-source.json --output moscow-city-audit/moscow-city-osm.json
node tools/build-camera-database.js
```
