/**
 * 定点人物 / 白鹭的位置配置（方便单独调，不影响模拟代码）
 * ------------------------------------------------------------------
 * at     世界坐标（米，x 东 / y 南）
 * heading  朝向角度：0=北、90=东、180=南、270=西（顺时针）
 *   只有一张图的定点场景（拍照/风筝/长椅/旅行团）忽略 heading。
 *
 * 选点规则：人只上步道、堤、草地和广场，不进水、不上车道；
 * 白鹭stand 站在近岸浅水（离岸 10–30 m），飞行的绕湖面上空。
 * 全部坐标都用「把相机对到该点、读画面中心最上层图层」的方式验过：
 * `ml-lake` 才是水，`ml-island-top` / `ml-causeway-*` / `ml-tier` 是陆地，
 * `ml-road` 是机动车道（人不站）。
 */
export const PEOPLE_POSITIONS = {
  // 3 只白鹭的盘旋圈：外西湖东侧、西里湖、三潭印月南，半径米
  flights: [
    { center: [300, 120], radius: 250, phase: 0.00 },
    { center: [-760, 260], radius: 170, phase: 0.34 },
    { center: [-430, 760], radius: 160, phase: 0.68 },
  ],

  statics: [
    // ---- 浅水白鹭 4 只：西里湖、三潭印月西岸、湖心亭东岸、花港 ----
    { type: 'bird_egret_stand', at: [-1150, -30], heading: 90 },
    { type: 'bird_egret_stand', at: [-602, 560], heading: 270 },
    { type: 'bird_egret_stand', at: [-438, -268], heading: 90 },
    { type: 'bird_egret_stand', at: [-780, 1220], heading: 180 },

    // ---- 垂钓老人 3 位：岸边朝水面 ----
    { type: 'people_fisher', at: [960, -240], heading: 270 },
    { type: 'people_fisher', at: [-1035, 250], heading: 90 },
    { type: 'people_fisher', at: [-400, -910], heading: 180 },

    // ---- 拍照游客 3 组：断桥东端 / 三潭印月对岸 / 雷峰塔前 ----
    // 断桥碑亭的 sprite 占地到 y=-1749（anchor 在亭前檐），人站 -1755 会被画到
    // 碑身上；往南挪到亭前台地/白堤步道口。
    { type: 'scene_photo_pair', at: [248, -1742], heading: 0 },
    { type: 'scene_photo_pair', at: [-350, 1250], heading: 0 },
    // 雷峰塔 sprite 半径 76 m、底边在 y≈1339；站 1300 会被画在塔身上。
    { type: 'scene_photo_pair', at: [0, 1362], heading: 0 },

    // ---- 放风筝的小孩 2 组：太子湾、柳浪闻莺草坪 ----
    { type: 'scene_kite_kid', at: [600, 900], heading: 120 },
    { type: 'scene_kite_kid', at: [790, 30], heading: 300 },

    // ---- 长椅情侣 2 组：白堤、孤山湖边步道 ----
    // 长椅要放在树冠空隙里：canvas 在静态层上方，被树冠盖住的人会浮在树叶上。
    // 白堤这一组原设在 (-46,-1290)，实测在白堤轴线外 38 m、已经落水；
    // 改到堤轴 (-46.1,-1328.7) 向湖一侧偏 3.3 m 的堤面上。
    { type: 'scene_bench_couple', at: [-42.8, -1326.5], heading: 180 },
    { type: 'scene_bench_couple', at: [-494, -886], heading: 180 },

    // ---- 旅行团 2 组：断桥东端、岳王庙门前 ----
    { type: 'scene_tour_group', at: [259, -1735], heading: 200 },
    // 岳庙山门 sprite 底边在 y≈-900；站 -905 等于站在门槛里，挪到门前月台。
    // 北山街中线在 y≈-888.3、路半宽 8 m，所以月台只能取到 -897 上下：
    // 再往北就进门洞，再往南就站上车道（原值 -892 距中线仅 4 m，压在车道上）。
    { type: 'scene_tour_group', at: [-1428.2, -897.9], heading: 270 },
  ],
};
