# SDK开发文档


## 一、集成SDK
###1.复制pnot*.aar到项目的/libs目录下（ *表示具体的版本号）
	  
###2.添加依赖 
	dependencies {

	
    implementation fileTree(dir: 'src\\main\\libs', include: ['*.aar', '*.jar'], exclude: [])
    
    //SDK 依赖的第三方库
    implementation 'com.polidea.rxandroidble2:rxandroidble:1.17.2'
    implementation 'io.reactivex.rxjava2:rxandroid:2.1.1'
    implementation 'io.reactivex.rxjava2:rxjava:2.2.8'
    
    implementation 'com.squareup.retrofit2:retrofit:2.5.0'
    implementation 'com.squareup.retrofit2:adapter-rxjava2:2.5.0'
    implementation 'com.squareup.retrofit2:converter-gson:2.5.0'
    implementation 'com.squareup.retrofit2:converter-scalars:2.5.0'

    implementation "io.reactivex.rxjava3:rxjava:3.1.8"

    implementation 'org.greenrobot:eventbus:3.3.1'
    implementation 'org.greenrobot:greendao:3.2.2'
    implementation 'com.koushikdutta.async:androidasync:3.1.0'

	}

## 二、SDK初始化

/*初始化 
*Context context 上下文  
*DeviceDataListener deviceDataListener  数据回调的接口对象
*/ 
public static void init(Context context, DeviceDataListener deviceDataListener);


//设备回调的接口，需要实现
public interface DeviceDataListener {
    public void onDeviceDataEvent(String data);   /// 设备数据回调
    public void onDeviceRecordData(byte[] data);  ///设备实时录音数据 opus格式
    public void onDeviceFileData(byte[] data);   ///设备文件数据 opus格式
}


## 三.方法说明

### 1、搜索、连接

    /// 开始搜索
    public static void startSearch();
    
    结果在onDeviceDataEvent接口返回，搜索json交互：
    格式：
    {
      "cmd":"cmd",
      "state":"state",
      "data":
      {
        "name":"name",
        "address":"address",
        "productType":"productType",

      }
    }
    说明：
    名称    描述
    cmd    标记：1
    state    标记：0 表示正常，非0表示异常
    name    蓝牙名称
    address    蓝牙地址
    productType    产品类型


    /// 停止搜索
    public static void stopSearch();
    
    ///是否连接设备
    public static void isDeviceConnected();
    
    /// 连接设备 参数：设备名称  设备mac地址
    public static void connectDevice(String name, String address);

    /// 断开连接
    public static void closeConnect();
    
    结果在onDeviceDataEvent接口返回，连接与断开连接的json交互：
    格式：
    {
      "cmd":"cmd",
      "state":"state",
      "data":
      {
        "connect_state":"connect_state",
        "name":"name",
        "address":"address"
      }
    }
    说明：
    名称    描述
    cmd    标记：2
    state    标记：0 表示正常，非0表示异常
    connect_state    1表示连接成功，0表示连接断开
    name    蓝牙名称
    address    蓝牙地址
    
    注：如果设备端关机等情况断开连接，SDK也会主动上报断开连接的数据；


### 2、录音

    /// 获取录音笔录音状态
    public static void getRecordState();
    
    结果在onDeviceDataEvent接口返回，json格式：
    {
      "cmd":"cmd",
      "state":"state",
      "data":
      {
        "recordState":" recordState"
      }
    }
    说明：
    名称    描述
    cmd    标记：9
    state    标记：0 表示正常，非0表示异常
    recordState    1  小机在录音状态 2小机不在录音状态

    
    /// 获取录音笔正在录音中时候的录音文件名称
    public static void getFileNameOnlyRecording();
    
    结果在onDeviceDataEvent接口返回，json格式：
    {
      "cmd":"cmd",
      "state":"state",
      "data":
      {
        "recordName":" recordName"
      }
    }
    说明：
    名称    描述
    cmd    标记：11
    state    标记：0 表示正常，非0表示异常
    recordName    文件名称


    ///获取当前录音时长，当录音笔设备是在录音状态的时候
    public static void getTimeOnlyRecording();
    
    结果在onDeviceDataEvent接口返回，json格式：
    {
      "cmd":"cmd",
      "state":"state",
      "data":
      {
        "recordTime":" recordTime"
      }
    }
    说明：
    名称    描述
    cmd    标记：10
    state    标记：0 表示正常，非0表示异常
    recordTime    当前录音时长，按秒为单位


    ** 由app端发起
    
    /// 启动录音
    public static void startRecord();

    /// 暂停录音
    public static void pauseRecord();
    
    /// 继续录音
    public static void continueRecord() ;

    /// 停止录音
    public static void stopRecord();
    
    结果在onDeviceDataEvent接口返回，录音json交互：
    格式：
    {
      "cmd":"cmd",
      "state":"state",
      "data":
      {
        "record_state":"record_state",
        "fileName":"fileName"
      }
    }
    说明：
    名称    描述
    cmd    标记：3
    state    标记：0 表示正常，非0表示异常
    record_state    0表示没有在录音或者停止录音，1表示正在录音， 2 暂停
    fileName  文件名
    
    录音数据在onDeviceRecordData接口返回，数据是opus格式，16k，单声道，40字节一帧；
    
    ** 由录音笔点击按键发起
    
    当录音笔连接上app的时候，用户点击录音笔的录音按键进行录音，暂停录音、继续录音、保存录音等操作的时候，app端需要返回对应响应，录音笔才会进入对应的操作；
    
    //为了区别app后台及前台，发送app当前状态给录音笔； 1 app进入前台  2 app进入后台，此方法需实现
    public static void sendAppShowState(int state);
    
    /// 返回按键开始录音
    public static void startBtnBackRecord();
    
    /// 返回按键暂停录音
    public static void pauseBtnBackRecord();
    
    /// 返回按键继续录音
    public static void continueBtnBackRecord();
    
    /// 返回按键停止录音
    public static void stopBtnBackRecord() ;
    
    
    录音笔按钮按键json数据：
     格式：
    {
      "cmd":"cmd",
      "state":"state",
      "data":
      {
        "event":"event"
      }
    }
    说明：
    名称    描述
    cmd    标记：8
    state    标记：0 表示正常，非0表示异常
    event    开始录音  1  保存录音 3  暂停录音 5  继续录音 7
    
    当app收到event为1的时候，表示录音笔请求进入录音，app做完成UI及逻辑处理后，调用startBtnBackRecord函数，录音笔进入开始录音操作；
    当app收到event为3的时候，表示录音笔请求停止录音，app做完成UI及逻辑处理后，调用stopBtnBackRecord函数，录音笔进入停止录音操作；
    当app收到event为5的时候，表示录音笔请求暂停录音，app做完成UI及逻辑处理后，调用pauseBtnBackRecord函数，录音笔进入暂停录音操作；
    当app收到event为7的时候，表示录音笔请求继续录音，app做完成UI及逻辑处理后，调用continueBtnBackRecord函数，录音笔进入继续录音操作；


### 3、文件操作

    /// 获取文件列表
    public static void getRecordFileList();
    录音文件名列表json交互：
    格式：
    {
      "cmd":"cmd",
      "state":"state",
      "data":
      [
        {
          "size":"size",
          "time":"time",
          "name":"name"
        }
      ]
    }
    说明：
    名称    描述
    cmd    标记：4
    state    标记：0 表示正常，非0表示异常
    finish    标记：0 表示正在传输，1表示传输完成
    size    文件大小，字节
    time    文件时长，秒
    name    文件名

    
    /// 开始传输录音文件，参数fileName  文件名，非空， 参数offset，偏移量，从哪里开始传递，如果整个文件传输，可以传递为0
    public static void startGetFile(String fileName, int offset);
    
    /// 开始传输录音文件  参数fileName  文件名，非空， 参数offset，偏移量，从哪里开始传递，参数end，传递到哪里截止，end 要比offset 大
    public static void startGetFileByFromToEnd(String fileName, int offset, int end);
    
    结果在onDeviceDataEvent接口返回，文件传输数据json格式：
    {
      "cmd":"cmd",
      "state":"state",
      "data":
      {
        "record_file_state":"record_file_state",
        "name":"name"
      }
    }
    说明：
    名称    描述
    cmd    标记：5
    state    标记：0 表示正常，非0表示异常
    record_file_state    0：传输完成； 1：文件不存在； 2：offset过大（预留）； 3：其他停止 4 : 传输中
    name    文件名称

    /// 停止传输录音文件  参数fileName  文件名，非空，
    public static void stopGetFile(String fileName);
    
    
    ///删除录音笔文件   参数文件名，文件名非空
    public static void deleteReordFile(String fileName);
    
    ///删除全部录音笔文件
    public static void deleteAllReordFile();
    
    结果在onDeviceDataEvent接口返回，删除单个和删除全部文件json格式：
    {
      "cmd":"cmd",
      "state":"state",
      "data":
      {
        "delete_state":"delete_state"
      }
    }
    说明：
    名称    描述
    cmd    标记：14
    state    标记：0 表示正常，非0表示异常
    delete_state    0：成功； 1：失败；

    
### 4、其它
    
    ///同步时间, 连接上设备后，需要先调用此方法把app时间同步给录音笔设备
    public static void syncTime();
    
    ///获取电池电量
    public static void getCBC();
    
    结果在onDeviceDataEvent接口返回，格式：
    {
      "cmd":"cmd",
      "state":"state",
      "data":
      {
        "cbc":"cbc"
      }
    }
    说明：
    名称    描述
    cmd    标记：6
    state    标记：0 表示正常，非0表示异常
    cbc    电量百分比  0~100 电量百分比   110   充电中


    ///获取SN码
    public static void getSn();
    格式：
    {
      "cmd":"cmd",
      "state":"state",
      "data":
      {
        "sn":"sn"
      }
    }
    说明：
    名称    描述
    cmd    标记：7
    state    标记：0 表示正常，非0表示异常
    sn    sn码
    
    
    /// 获取容量大小
    public static void getDeviceCapacity();
    
    结果在onDeviceDataEvent接口返回，容量数据返回
    格式：
    {
      "cmd":"cmd",
      "state":"state",
      "data":
      {
        "residueSpace":"residueSpace",
        "totalSpace":"totalSpace"
      }
    }
    说明：
    名称    描述
    cmd    标记：13
    state    标记：0 表示正常，非0表示异常
    residueSpace    剩余空间，KB
    totalSpace    总空间，KB


    /// 获取当前增益
    public static void getDeviceGain();
    结果在onDeviceDataEvent接口返回，格式：
    {
      "cmd":"cmd",
      "state":"state",
      "data":
      {
        "gain":"gain"
      }
    }
    说明：
    名称    描述
    cmd    标记：15
    state    标记：0 表示正常，非0表示异常
    gain    1：低   2：中   3：高
    
    /// 设置当前增益  参数：gain 值：1：低   2：中   3：高
    public static void setDeviceGain(int gain);
    结果在onDeviceDataEvent接口返回，格式：
    {
      "cmd":"cmd",
      "state":"state",
      "data":
      {
        "gain_state":"gain_state "
      }
    }
    说明：
    名称    描述
    cmd    标记：16
    state    标记：0 表示正常，非0表示异常
    gain_state    0：成功； 1：失败；






























 
