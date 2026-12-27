import type { LandmarkCategory, LandmarkInfo, Vec3 } from '../types/world'

// Frozen V4 survey sample for integration tests. Keep the renderer and the
// room protocol independent of changes to the locally installed asset pack.
const survey: [string, string, string, Vec3, LandmarkCategory, 'indoor' | 'protected' | 'outdoor'][] = [
  ['dongfanghong_square', '东方红广场', '向西望向纪念台与岳麓山', [20.5, 0.044, -0.5], 'heritage', 'protected'],
  ['yuelu_gate', '岳麓书院', '千年学府 · 头门外坪', [-187, 3.418, -85], 'heritage', 'protected'],
  ['school_arch', '书院牌坊', '牌楼路东端 · 湘江畔', [975, -15.759, 57], 'heritage', 'protected'],
  ['south_campus_lawn', '南校区草坪', '校一楼前 · 香樟树下', [28, -0.138, 41], 'campus-life', 'outdoor'],
  ['grand_auditorium', '大礼堂', '重檐歇山 · 西门石阶', [-185, 3.534, -70], 'heritage', 'protected'],
  ['name_stone', '湖南大学校碑', '校名石刻与旧馆遗柱', [894, -11.537, 74], 'heritage', 'protected'],
  ['zibei_pavilion', '自卑亭', '行远自迩 · 登高自卑', [77, -0.926, -6], 'heritage', 'protected'],
  ['red_hall', '校一办公楼', '红楼北庭 · 实事求是', [15, 0.031, 37], 'heritage', 'protected'],
  ['south_stadium', '南校体育场', '红跑道、绿茵场与弧顶体育馆', [162, -3.48, -106], 'sports-lake', 'outdoor'],
  ['peach_lake', '桃子湖', '湖畔驳岸 · 折桥方亭与岳麓倒影', [688, -13.797, 14], 'sports-lake', 'outdoor'],
  ['old_library', '特藏分馆', '老图书馆遗址 · 门廊前', [-52, 2.615, -68], 'heritage', 'protected'],
  ['basketball_courts', '南校篮球场', '南侧场地 · 球场边线', [231, -3.496, -31], 'sports-lake', 'outdoor'],
  ['zigzag_view', '桃子湖折桥', '岸上远眺折桥与方亭', [734, -15.218, -16], 'sports-lake', 'outdoor'],
  ['pailou_road', '牌楼路岗亭', '东西干道 · 岗亭前', [306, -4.528, 5], 'campus-life', 'outdoor'],
  ['main_library', '图书馆总馆', '可进入 · 3 层', [46.73, 0.187, -44.78], 'academic', 'indoor'],
  ['fulin_hall', '复临舍', '可进入 · 3 层', [85.541, -0.494, 125.078], 'academic', 'indoor'],
  ['faculty_office', '第二办公楼', '可进入 · 3 层', [68.359, 0.043, 83.192], 'academic', 'indoor'],
  ['north_teaching', '教学北楼', '可进入 · 3 层', [181.094, -2.681, 45.433], 'academic', 'indoor'],
  ['central_teaching', '教学中楼', '可进入 · 3 层', [197.301, -3.104, 140.647], 'academic', 'indoor'],
  ['electrical_hall', '电气与信息工程学院', '可进入 · 2 层', [167.661, -3.281, -189.044], 'academic', 'indoor'],
  ['business', '工商管理学院', '可进入 · 2 层', [130.063, -3.029, 315.37], 'academic', 'indoor'],
  ['yifu_hall', '逸夫楼', '可进入 · 2 层', [-20.08, -0.113, 267.379], 'academic', 'indoor'],
  ['civil_eng', '土木工程学院', '可进入 · 3 层', [276.126, -5.107, 218.72], 'academic', 'indoor'],
  ['law_school', '法学院', '可进入 · 3 层', [338.048, -5.114, 46.108], 'academic', 'indoor'],
  ['fifth_canteen', '第五食堂', '可进入 · 2 层', [426.462, -6.916, 98.874], 'campus-life', 'indoor'],
  ['peach_lake_design', '设计艺术学院桃子湖教学区 D2', '可进入 · 2 层', [641.787, -8.195, -114.464], 'academic', 'indoor'],
  ['south_gym', '南校体育馆', '可进入 · 2 层', [240.649, -3.503, -77.57], 'sports-lake', 'indoor'],
  ['mechanical', '机械与运载工程学院', '可进入 · 2 层', [293.39, -5.155, 147.117], 'academic', 'indoor'],
  ['organic_chem', '化工院有机楼', '可进入 · 2 层', [247.758, -2.006, -226.104], 'academic', 'indoor'],
  ['dorm_14', '十四舍', '可进入 · 3 层', [595.958, -9.238, 43.03], 'campus-life', 'indoor'],
  ['engineering_lab', '工程实验大楼', '可进入 · 2 层', [235.284, -5.084, 350.26], 'academic', 'indoor'],
  ['green_building', '绿建中心', '可进入 · 2 层', [345.804, -6.923, 338.271], 'academic', 'indoor'],
]

export const southCampus: LandmarkInfo[] = survey.map(([id, name, subtitle, position, category, access]) => ({
  id, name, subtitle, position, category, lookAt: [position[0], 0, position[2] - 1], chunkId: 'core_plaza',
  protected: access === 'protected', enterable: access === 'indoor',
  interiorId: access === 'indoor' ? id : undefined,
}))
